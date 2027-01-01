import { createClient } from '@supabase/supabase-js'
import {
  describeMeeting, handleFirefliesPayload, isValidFirefliesSignature, processSavedFirefliesDelivery,
  receiveFirefliesDelivery, saveFirefliesDelivery, transcribed,
} from './fireflies.mjs'
import { chatOpportunity } from './chat.mjs'
import { CLIENT_ERROR_MAX_BODY_BYTES, createClientErrorReceiver } from './lib/client-error.mjs'
import { must } from './lib/database.mjs'
import { errorFields, log } from './lib/log.mjs'
import { createMeetingDecisions, MEETING_DECISION_MAX_BODY_BYTES, MEETING_DECISIONS_PATH } from './lib/meeting-decisions.mjs'
import {
  createUserScopedSupabaseClient, normalizeFirefliesWebhookPayload, resolveHttpBodyLimits, respondToOpportunityChatRequest,
} from './lib/worker-foundation.mjs'
import { workerCommit } from './runtime.mjs'

async function verifySupabaseUser(ctx, token) {
  return ctx.boundaries.verifyAccess(ctx.sb, token)
}

async function resolveCrmProfile(ctx, token) {
  const userClient = createUserScopedSupabaseClient({
    createClient,
    url: ctx.supabaseUrl,
    publishableKey: ctx.supabaseKeys.publishableKey,
    token,
  })
  return ctx.boundaries.resolveCrmProfile(userClient)
}

export async function verifyDatabaseHealth(ctx, query = () => (
  ctx.crm('email_message')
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

export function createWorkerHttpHandler(ctx, {
  bodyLimits = resolveHttpBodyLimits(ctx.env),
  readBody = ctx.boundaries.readJsonBody,
  validateSignature = (rawBody, signature) => isValidFirefliesSignature(ctx, rawBody, signature),
  verifyToken = (token) => verifySupabaseUser(ctx, token),
  loadProfile = (token) => resolveCrmProfile(ctx, token),
  checkHealth = () => verifyDatabaseHealth(ctx),
  chat = (opportunityId, question) => chatOpportunity(ctx, opportunityId, question),
  processFireflies = (payload) => receiveFirefliesDelivery(ctx, payload),
  trackWork = /** @type {(work: Promise<unknown>) => void} */ (() => {}),
  commit = workerCommit(ctx.env),
  log: write = log,
  decisions = createMeetingDecisions({
    db: () => ctx.sb,
    verifyToken,
    loadProfile,
    describe: (meetingId) => describeMeeting(ctx, meetingId),
    save: (meetingId) => saveFirefliesDelivery(ctx, meetingId, transcribed(meetingId)),
    importSaved: (meetingId) => processSavedFirefliesDelivery(ctx, meetingId, transcribed(meetingId), (payload) => handleFirefliesPayload(ctx, payload)),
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

export async function firefliesServer(ctx) {
  const { createServer } = await import('node:http')
  const port = Number(ctx.env.PORT || 8787)
  const bodyLimits = resolveHttpBodyLimits(ctx.env)
  const inFlight = new Set()
  const trackWork = (work) => {
    inFlight.add(work)
    void work.finally(() => inFlight.delete(work))
  }
  const server = createServer(createWorkerHttpHandler(ctx, { bodyLimits, trackWork }))
  installShutdownHandlers({ server, inFlight })
  server.listen(port, '0.0.0.0', () => log('info', 'service_listening', { port, message: `fireflies-server (supabase) listening on ${port}` }))
}
