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
import { pathToFileURL } from 'node:url'
import { validateCommandEnvironment } from './lib/worker-foundation.mjs'
import { errorFields, log, logCrash, setLogJob } from './lib/log.mjs'

import {
  applyProviderRegistryForTarget as applyProviderRegistryForTargetWithRuntime,
  chatCompletion as chatCompletionWithRuntime,
  chatCompletionTarget as chatCompletionTargetWithRuntime,
  chatCompletionTargets as chatCompletionTargetsWithRuntime,
} from './ai/completion.mjs'
import {
  drainFirefliesRetries as drainRetries, findMissingMeetings as findMissing,
  firefliesImport, handleFirefliesPayload as handlePayload, receiveFirefliesDelivery as receiveDelivery,
} from './fireflies.mjs'
import { contactSync } from './jobs/contact-sync.mjs'
import { applyIgnoreRules as applyIgnoreRulesWithRuntime } from './jobs/ignore-rules.mjs'
import { reroute } from './jobs/reroute.mjs'
import { outlookIngest } from './jobs/outlook.mjs'
import { summarize } from './jobs/summarize.mjs'
import {
  matchOpportunity as matchOpportunityWithRuntime,
} from './routing/match.mjs'
import { routeEmail as routeEmailWithRuntime } from './routing/route-email.mjs'
import { createRuntime, createRuntimeState, loadEnvironmentFile, workerCommit } from './runtime.mjs'
import { createWorkerHttpHandler as createHttpHandler, firefliesServer, verifyDatabaseHealth as checkDatabaseHealth } from './server.mjs'

export { loadEnvironmentFile, workerCommit }
export { installShutdownHandlers, shutdownServer } from './server.mjs'

export { buildRerouteWrite, runReroute } from './jobs/reroute.mjs'
export { addressRuleMatches, matchingAddressRule, ruleTypeOf } from './routing/rules.mjs'
export {
  createGraphCursorStore, createOutlookFailureStore, resolveOutlookDeltaSettings,
  resolveOutlookMailboxes, runOutlookDeltaSync, validateGraphDeltaLink,
} from './jobs/outlook.mjs'

const activeRuntime = createRuntimeState()
let runtimeEnv = activeRuntime.env

/** @param {Record<string, any>} [overrides] test doubles for the client and the boundaries */
export function initializeRuntime(env = process.env, overrides = {}) {
  try {
    createRuntime(env, overrides, activeRuntime)
  } finally {
    runtimeEnv = activeRuntime.env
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

export const createWorkerHttpHandler = (options) => createHttpHandler(activeRuntime, options)
export const verifyDatabaseHealth = (query) => checkDatabaseHealth(activeRuntime, query)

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
  else if (command === 'fireflies-server') await firefliesServer(activeRuntime)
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
