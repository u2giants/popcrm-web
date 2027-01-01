// CRM companion worker for the shared Supabase backend.
//
// This file is the active runtime for POP CRM host workers and the Fireflies
// webhook/chat server. It lives in popcrm-web so the retired backend can remain
// legacy rollback/reference context only.
//
// Legacy collection/field mapping into shared Supabase:
//   retailer / ingested_domains -> core.customer       (customers = customer_status in ACTIVE/POTENTIAL)
//   buyer / ingested_contact    -> core.contact (+ core.contact_company for scope/type/department)
//   crm_department              -> crm.department      (retailer->company_id, primary_buyer->primary_contact_id)
//   crm_opportunity             -> crm.opportunity     (retailer->company_id, department->department_id, project->project_id)
//   crm_email_message           -> crm.email_message   (retailer->company_id, department->department_id, opportunity->opportunity_id)
//   crm_meeting_note            -> crm.meeting_note     (name->title, date->meeting_at, summary->body)
//   crm_ignore_rule             -> crm.ignore_rule
//   crm_ai_model_config         -> crm.ai_model_config
//   crm_meeting_note_attendee   -> (no shared table yet) stored as participants text + metadata
//
// Commands:
//   outlook-ingest | reroute | fireflies-server | contact-sync | summarize | apply-ignore-rules
//
// Env:
//   SUPABASE_URL=https://tcscehehgeiijilylezv.supabase.co   (preview first)
//   SUPABASE_SECRET_KEY=<server-only>                       (NEVER expose to the browser)
//   SUPABASE_PUBLISHABLE_KEY                                (requests made for a signed-in person)
//   MS_TENANT_ID/MS_CLIENT_ID/MS_CLIENT_SECRET or AZURE_* ; OUTLOOK_MAILBOXES (required for outlook-ingest) ; OUTLOOK_GATED
//   FIREFLIES_API_KEY, FIREFLIES_WEBHOOK_SECRET, OPENROUTER_API_KEY, OPENAI_API_KEY
//   (OPENAI_ROUTE=openrouter sends OpenAI models back through OpenRouter), PORT=8787
//   SCALEDOWN_API_KEY, SCALEDOWN_ROUTING_MIN_CONFIDENCE (email routing fallback)
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { parseEnv } from 'node:util'
import { createClient } from '@supabase/supabase-js'
import { CLIENT_ERROR_MAX_BODY_BYTES, createClientErrorReceiver } from './lib/client-error.mjs'
import {
  createUserScopedSupabaseClient,
  normalizeFirefliesWebhookPayload,
  resolveHttpBodyLimits,
  respondToOpportunityChatRequest,
  validateCommandEnvironment,
} from './lib/worker-foundation.mjs'
import { createMeetingDecisions, MEETING_DECISION_MAX_BODY_BYTES, MEETING_DECISIONS_PATH } from './lib/meeting-decisions.mjs'
import { errorFields, log, logCrash, setLogJob } from './lib/log.mjs'

import {
  applyProviderRegistryForTarget as applyProviderRegistryForTargetWithRuntime,
  chatCompletion as chatCompletionWithRuntime,
  chatCompletionTarget as chatCompletionTargetWithRuntime,
  chatCompletionTargets as chatCompletionTargetsWithRuntime,
} from './ai/completion.mjs'
import { chatOpportunity as chatOpportunityWithRuntime } from './chat.mjs'
import {
  describeMeeting, drainFirefliesRetries as drainRetries, findMissingMeetings as findMissing,
  firefliesImport, handleFirefliesPayload as handlePayload, isValidFirefliesSignature,
  processSavedFirefliesDelivery, receiveFirefliesDelivery as receiveDelivery,
  saveFirefliesDelivery, transcribed,
} from './fireflies.mjs'
import { contactSync } from './jobs/contact-sync.mjs'
import { applyIgnoreRules as applyIgnoreRulesWithRuntime } from './jobs/ignore-rules.mjs'
import { reroute } from './jobs/reroute.mjs'
import { outlookIngest } from './jobs/outlook.mjs'
import { summarize } from './jobs/summarize.mjs'
import { must } from './lib/database.mjs'
import {
  matchOpportunity as matchOpportunityWithRuntime,
} from './routing/match.mjs'
import { routeEmail as routeEmailWithRuntime } from './routing/route-email.mjs'
import { createRuntime, createRuntimeState } from './runtime.mjs'

export { buildRerouteWrite, runReroute } from './jobs/reroute.mjs'
export { addressRuleMatches, matchingAddressRule, ruleTypeOf } from './routing/rules.mjs'
export {
  createGraphCursorStore, createOutlookFailureStore, resolveOutlookDeltaSettings,
  resolveOutlookMailboxes, runOutlookDeltaSync, validateGraphDeltaLink,
} from './jobs/outlook.mjs'

const activeRuntime = createRuntimeState()
let SUPABASE_URL
let supabaseKeys = activeRuntime.supabaseKeys
let sb
let crm
let core
let upstreamSettings = activeRuntime.settings.upstream
let runtimeEnv = activeRuntime.env
let boundaries = activeRuntime.boundaries
let sharedRoutingDomains

// The commit this code was built from. Dockerfile.worker bakes it into the
// image; a run straight from a checkout has none and says so.
export function workerCommit(env = process.env) {
  return env.CRM_WORKER_COMMIT?.trim() || 'unknown'
}

export function loadEnvironmentFile(env = process.env) {
  const file = env.CRM_WORKER_ENV_FILE || env.POPPIM_ENV_FILE
  if (!file) return
  for (const [key, value] of Object.entries(parseEnv(readFileSync(file, 'utf8')))) {
    env[key] ??= value
  }
}

/** @param {Record<string, any>} [overrides] test doubles for the client and the boundaries */
export function initializeRuntime(env = process.env, overrides = {}) {
  try {
    createRuntime(env, overrides, activeRuntime)
  } finally {
    ({
      env: runtimeEnv, supabaseUrl: SUPABASE_URL, supabaseKeys, sb, crm, core, boundaries, sharedRoutingDomains,
      settings: { upstream: upstreamSettings },
    } = activeRuntime)
  }
}

export function chatCompletionTargets(model, env = runtimeEnv, routes = new Map()) {
  return chatCompletionTargetsWithRuntime(activeRuntime, model, env, routes)
}

export function chatCompletionTarget(model, env = runtimeEnv, routes = new Map()) {
  return chatCompletionTargetWithRuntime(activeRuntime, model, env, routes)
}

/**
 * @param {Parameters<typeof applyProviderRegistryForTargetWithRuntime>[1]} target
 * @param {Parameters<typeof applyProviderRegistryForTargetWithRuntime>[3]} [options]
 */
export function applyProviderRegistryForTarget(target, body, options = {}) {
  return applyProviderRegistryForTargetWithRuntime(activeRuntime, target, body, options)
}

export function chatCompletion(label, title, model, payload) {
  return chatCompletionWithRuntime(activeRuntime, label, title, model, payload)
}

function chatOpportunity(opportunityId, question) {
  return chatOpportunityWithRuntime(activeRuntime, opportunityId, question)
}

// Keep the entry point's routing signatures for existing callers.
export function matchOpportunity(input) {
  return matchOpportunityWithRuntime(activeRuntime, input)
}

export function routeEmail(input) {
  return routeEmailWithRuntime(activeRuntime, input)
}

export function applyIgnoreRules() {
  return applyIgnoreRulesWithRuntime(activeRuntime)
}

export const handleFirefliesPayload = (payload) => handlePayload(activeRuntime, payload)
export const receiveFirefliesDelivery = (payload, options) => receiveDelivery(activeRuntime, payload, options)
export const drainFirefliesRetries = (options) => drainRetries(activeRuntime, options)
export const findMissingMeetings = (options) => findMissing(activeRuntime, options)

async function verifySupabaseUser(token) {
  return boundaries.verifyAccess(sb, token)
}

async function resolveCrmProfile(token) {
  const userClient = createUserScopedSupabaseClient({
    createClient,
    url: SUPABASE_URL,
    publishableKey: supabaseKeys.publishableKey,
    token,
  })
  return boundaries.resolveCrmProfile(userClient)
}

export async function verifyDatabaseHealth(query = () => (
  crm('email_message')
    .select('id')
    .limit(1)
    .abortSignal(AbortSignal.timeout(5_000))
)) {
  const rows = must(await query())
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('database_health_empty')
  }
  return true
}

export function createWorkerHttpHandler({
  bodyLimits = /** @type {ReturnType<typeof resolveHttpBodyLimits>} */ (activeRuntime.settings.httpBodyLimits),
  readBody = boundaries.readJsonBody,
  validateSignature = (rawBody, signature) => isValidFirefliesSignature(activeRuntime, rawBody, signature),
  verifyToken = verifySupabaseUser,
  loadProfile = resolveCrmProfile,
  checkHealth = verifyDatabaseHealth,
  chat = chatOpportunity,
  processFireflies = receiveFirefliesDelivery,
  trackWork = /** @type {(work: Promise<unknown>) => void} */ (() => {}),
  commit = workerCommit(runtimeEnv),
  log: write = log,
  decisions = createMeetingDecisions({
    db: () => sb,
    verifyToken,
    loadProfile,
    describe: (meetingId) => describeMeeting(activeRuntime, meetingId),
    save: (meetingId) => saveFirefliesDelivery(activeRuntime, meetingId, transcribed(meetingId)),
    importSaved: (meetingId) => processSavedFirefliesDelivery(activeRuntime, meetingId, transcribed(meetingId), handleFirefliesPayload),
    log: write,
  }),
} = {}) {
  const trackImport = (meetingId, finished) => trackWork(Promise.resolve(finished).catch((error) => {
    write('error', 'fireflies_processing_failed', {
      meetingId,
      name: typeof error?.name === 'string' ? error.name : 'Error',
      code: typeof error?.code === 'string' ? error.code : undefined,
      status: Number.isInteger(error?.status) ? error.status : undefined,
    })
  }))
  const receiveClientError = createClientErrorReceiver({ verifyToken, loadProfile, workerCommit: commit, log: write })
  return async (req, res) => {
    const origin = req.headers.origin || ''
    const allowedOrigin = /^https:\/\/crm(-dev)?\.designflow\.app$/.test(origin) ? origin : 'https://crm.designflow.app'
    const jsonHeaders = {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': allowedOrigin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'content-type,authorization,x-hub-signature,x-fireflies-signature',
    }
    try {
      if (req.method === 'OPTIONS') { res.writeHead(204, jsonHeaders); res.end(); return }
      if (req.method === 'GET' && req.url?.split('?')[0] === '/health') {
        try {
          await checkHealth()
          res.writeHead(200, jsonHeaders)
          res.end(JSON.stringify({ ok: true, git_sha: commit }))
        } catch (error) {
          write('error', 'database_health_check_failed', {
            name: typeof error?.name === 'string' ? error.name : 'Error',
            code: typeof error?.code === 'string' ? error.code : undefined,
          })
          res.writeHead(503, jsonHeaders)
          res.end(JSON.stringify({ ok: false, git_sha: commit }))
        }
        return
      }
      if (req.method === 'POST' && req.url === '/s/opportunity-chat') {
        const { rawBody } = await readBody(req, { maxBytes: bodyLimits.opportunityChat })
        await respondToOpportunityChatRequest({
          response: res,
          headers: jsonHeaders,
          authorization: req.headers.authorization,
          rawBody: rawBody.toString('utf8'),
          verifyToken,
          loadProfile,
          chat,
          log: write,
          logDenied: ({ status, userId }) => {
            write('warn', 'opportunity_chat_access_denied', { status, userId })
          },
        })
        return
      }
      if (req.method === 'GET' && req.url === MEETING_DECISIONS_PATH) {
        const { status, body } = await decisions.list(req.headers.authorization)
        res.writeHead(status, jsonHeaders)
        res.end(JSON.stringify(body))
        return
      }
      if (req.method === 'POST' && req.url === MEETING_DECISIONS_PATH) {
        const { body: answer } = await readBody(req, { maxBytes: MEETING_DECISION_MAX_BODY_BYTES })
        const { status, body, finished } = await decisions.decide(req.headers.authorization, answer)
        if (finished) trackImport(answer.meetingId, finished)
        res.writeHead(status, jsonHeaders)
        res.end(JSON.stringify(body))
        return
      }
      if (req.method === 'POST' && req.url === '/s/client-error') {
        const { body } = await readBody(req, { maxBytes: CLIENT_ERROR_MAX_BODY_BYTES })
        res.writeHead(await receiveClientError({ authorization: req.headers.authorization, body }), jsonHeaders)
        res.end()
        return
      }
      if (req.method !== 'POST' || !['/s/fireflies-webhook', '/webhooks/fireflies'].includes(req.url || '')) {
        res.writeHead(404, jsonHeaders)
        res.end(JSON.stringify({ error: 'not_found' }))
        return
      }
      const signature = req.headers['x-hub-signature'] || req.headers['x-fireflies-signature']
      const { body: payload } = await readBody(req, {
        maxBytes: bodyLimits.fireflies,
        beforeParse: async (rawBody) => {
          if (!await validateSignature(rawBody, signature)) {
            throw Object.assign(new Error('invalid_signature'), { status: 401, code: 'invalid_signature' })
          }
        },
      })
      const normalized = normalizeFirefliesWebhookPayload(payload)
      if (normalized.error) {
        res.writeHead(400, jsonHeaders)
        res.end(JSON.stringify({ success: false, errors: [normalized.error] }))
        return
      }
      if (normalized.skipped) {
        res.writeHead(200, jsonHeaders)
        res.end(JSON.stringify({ success: true, skipped: normalized.skipped, event: normalized.event }))
        return
      }

      // Save first, answer second (#129): nothing is confirmed that a restart
      // could still lose.
      const { finished } = await processFireflies(payload)
      trackImport(normalized.meetingId, finished)
      res.writeHead(202, jsonHeaders)
      res.end(JSON.stringify({ success: true, accepted: true, meetingId: normalized.meetingId }))
    } catch (error) {
      if (error?.status === 401 && error?.code === 'invalid_signature') {
        res.writeHead(401, jsonHeaders)
        res.end(JSON.stringify({ success: false, errors: ['invalid signature'] }))
        return
      }
      if (error?.status === 400 || error?.status === 413) {
        res.writeHead(error.status, jsonHeaders)
        res.end(JSON.stringify({ error: error.code }))
        return
      }
      if (error?.code === 'fireflies_save_failed') {
        write('error', 'fireflies_not_saved', { meetingId: error.meetingId, ...errorFields(error.cause) })
        res.writeHead(503, jsonHeaders)
        res.end(JSON.stringify({ success: false, errors: ['not_saved'] }))
        return
      }
      write('error', 'worker_request_failed', {
        route: req.url?.split('?')[0] || null,
        name: typeof error?.name === 'string' ? error.name : 'Error',
        code: typeof error?.code === 'string' ? error.code : undefined,
        status: Number.isInteger(error?.status) ? error.status : undefined,
      })
      res.writeHead(500, jsonHeaders)
      res.end(JSON.stringify({ success: false, errors: ['internal_error'] }))
    }
  }
}

const SHUTDOWN_DEADLINE_MS = 20_000

/**
 * Stops accepting connections, then waits for open requests and the meetings
 * they started. Returns false when the deadline came first; unfinished
 * meetings stay saved for a later timer run.
 */
export async function shutdownServer({ server, inFlight, deadlineMs = SHUTDOWN_DEADLINE_MS }) {
  let timer
  const deadline = new Promise((resolve) => { timer = setTimeout(() => resolve(false), deadlineMs) })
  const finished = (async () => {
    await new Promise((resolve) => server.close(resolve))
    await Promise.allSettled(inFlight)
    return true
  })()
  try {
    return await Promise.race([finished, deadline])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * @param {{ server: import('node:http').Server, inFlight: Set<unknown>, proc?: any, deadlineMs?: number }} options
 *   `proc` is any: tests pass a stand-in for the process.
 */
export function installShutdownHandlers({ server, inFlight, proc = process, deadlineMs }) {
  let stopping = false
  const stop = async (signal) => {
    if (stopping) return
    stopping = true
    log('info', 'service_stopping', { message: `fireflies-server stopping on ${signal}` })
    const clean = await shutdownServer({ server, inFlight, deadlineMs })
    log(clean ? 'info' : 'warn', 'service_stopped', {
      clean, meetingsLeftSaved: clean ? 0 : inFlight.size,
      message: clean ? 'fireflies-server stopped' : `fireflies-server stopped at the deadline, ${inFlight.size} meeting(s) left saved`,
    })
    proc.exit(0)
  }
  proc.on('SIGTERM', stop)
  proc.on('SIGINT', stop)
}

async function firefliesServer() {
  const { createServer } = await import('node:http')
  const port = Number(runtimeEnv.PORT || 8787)
  activeRuntime.settings.httpBodyLimits = resolveHttpBodyLimits(runtimeEnv)
  const inFlight = new Set()
  const trackWork = (work) => {
    inFlight.add(work)
    void work.finally(() => inFlight.delete(work))
  }
  const server = createServer(createWorkerHttpHandler({ trackWork }))
  installShutdownHandlers({ server, inFlight })
  server.listen(port, '0.0.0.0', () => log('info', 'service_listening', { port, message: `fireflies-server (supabase) listening on ${port}` }))
}

// Timer-run commands (systemd popcrm-*.timer units). Saved Fireflies
// deliveries (#68, #129) drain at the start of each of these, whichever fires first.
const TIMER_COMMANDS = new Set(['outlook-ingest', 'reroute', 'contact-sync', 'summarize', 'apply-ignore-rules'])

export async function main(argv = process.argv, env = process.env, overrides = {}) {
  const command = argv[2] || 'help'
  setLogJob(command)
  loadEnvironmentFile(env)
  log('info', 'job_started', { commit: workerCommit(env), message: `crm-worker ${command}: commit ${workerCommit(env)}` })
  validateCommandEnvironment(command, env)
  initializeRuntime(env, overrides)
  if (TIMER_COMMANDS.has(command)) {
    try {
      await drainFirefliesRetries()
    } catch (error) {
      // A stuck retry queue must not take the timer command down with it.
      log('warn', 'fireflies_retry_drain_failed', errorFields(error))
    }
  }
  if (command === 'reroute' && runtimeEnv.FIREFLIES_API_KEY?.trim()) {
    try {
      await findMissingMeetings()
    } catch (error) {
      log('error', 'fireflies_meeting_search_failed', errorFields(error))
    }
  }
  if (command === 'outlook-ingest') await outlookIngest(activeRuntime)
  else if (command === 'reroute') await reroute(activeRuntime)
  else if (command === 'fireflies-server') await firefliesServer()
  else if (command === 'fireflies-import') await firefliesImport(activeRuntime, argv[3])
  else if (command === 'contact-sync') await contactSync(activeRuntime)
  else if (command === 'summarize') await summarize(activeRuntime)
  else if (command === 'apply-ignore-rules') await applyIgnoreRules()
  else log('info', 'usage', { message: 'Usage: node workers/crm-worker-supabase.mjs <outlook-ingest|reroute|fireflies-server|fireflies-import <meeting id>|contact-sync|summarize|apply-ignore-rules>' })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Node would print the raw error, which can hold an address or a name.
  const crash = (error) => { logCrash(error); process.exit(1) }
  process.on('uncaughtException', crash)
  await main().catch(crash)
}
