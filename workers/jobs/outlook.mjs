import { readFileSync, writeFileSync } from 'node:fs'
import { INTERNAL_DOMAIN } from '../../shared/crm-rules/domains.mjs'
import { must } from '../lib/database.mjs'
import { errorFields, log } from '../lib/log.mjs'
import { messageText } from '../lib/message-text.mjs'
import { extractOrderNumbers } from '../lib/order-patterns.mjs'
import { isStoredOutlookMessage, outlookIdentity } from '../lib/outlook-identity.mjs'
import { upstreamFetch } from '../lib/worker-foundation.mjs'
import { orderPatternsFor } from '../routing/match.mjs'
import { normalizeRoute, routeEmail } from '../routing/route-email.mjs'
import { displayNameMap, participantAddresses, routeColumns } from '../routing/rules.mjs'
import { updateOpportunitySummary } from './summarize.mjs'

/** @typedef {import('../runtime.mjs').WorkerRuntime} WorkerRuntime */

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0'
const LOGIN_BASE = 'https://login.microsoftonline.com'
const OUTLOOK_PAGE_SIZE = 50
const GRAPH_HOST = 'graph.microsoft.com'
const OUTLOOK_CURSOR_CONCURRENCY_RETRY_MAX = 2
// A message is retried on later ingest runs up to this many attempts before it
// is quarantined (recorded and skipped) so the cursor can advance.
const OUTLOOK_MESSAGE_FAILURE_LIMIT = 3
const DEFAULT_OUTLOOK_QUARANTINE_FILE = '/home/ai/.crm-worker-outlook-quarantine.json'
const OUTLOOK_QUARANTINE_ERROR_MAX = 500
const OUTLOOK_CURSOR_PURPOSE = 'microsoft-graph-mail-delta'

function cursorRpcResult(result, operation) {
  if (!result?.error) return result?.data
  /** @type {Error & { code?: string }} */
  const error = new Error(`Outlook cursor ${operation} failed`)
  error.code = result.error.code
  throw error
}

export function createGraphCursorStore(client) {
  return {
    load: async (cursorKey) => cursorRpcResult(
      await client.schema('crm').rpc('load_worker_delta_cursor', { p_cursor_key: cursorKey }),
      'load',
    ),
    save: async ({ cursorKey, mailbox, deltaLink, expectedVersion }) => cursorRpcResult(
      await client.schema('crm').rpc('save_worker_delta_cursor', {
        p_cursor_key: cursorKey,
        p_purpose: OUTLOOK_CURSOR_PURPOSE,
        p_owner_identity: mailbox,
        p_delta_link: deltaLink,
        p_expected_version: expectedVersion,
      }),
      'save',
    ),
  }
}

// --- Microsoft Graph (unchanged) ----------------------------------------------
/** @param {WorkerRuntime} ctx */
async function graphToken(ctx) {
  const tenant = ctx.env.AZURE_TENANT_ID || ctx.env.MS_TENANT_ID
  const client = ctx.env.AZURE_CLIENT_ID || ctx.env.MS_CLIENT_ID
  const secret = ctx.env.AZURE_CLIENT_SECRET || ctx.env.MS_CLIENT_SECRET
  if (!tenant || !client || !secret) throw new Error('Missing Microsoft Graph credentials')
  const body = new URLSearchParams({ grant_type: 'client_credentials', client_id: client, client_secret: secret, scope: 'https://graph.microsoft.com/.default' })
  const res = await upstreamFetch(ctx, 'Microsoft Graph token', `${LOGIN_BASE}/${tenant}/oauth2/v2.0/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body }, { timeoutMs: ctx.settings.upstream.GRAPH_FETCH_TIMEOUT_MS, retryTransient: true })
  if (!res.ok) throw new Error(`Graph token failed: HTTP ${res.status}`)
  return (await res.json()).access_token
}
// A saved delta link keeps asking for the fields it was created with. Raise the
// version whenever OUTLOOK_MESSAGE_FIELDS changes: each inbox is then reread
// once, and messages already stored are recognised, not stored again (#143).
const OUTLOOK_CURSOR_VERSION = 'v2'
const OUTLOOK_MESSAGE_FIELDS = ['id', 'internetMessageId', 'subject', 'receivedDateTime', 'bodyPreview', 'body', 'from', 'toRecipients', 'ccRecipients', 'isRead']

function outlookCursorKey(mailbox) {
  return `outlook-ingest:${OUTLOOK_CURSOR_VERSION}:${String(mailbox).trim().toLowerCase()}`
}

export function resolveOutlookDeltaSettings(env) {
  const value = env.OUTLOOK_DELTA_EXPIRED_RESYNC_MAX
  if (value !== undefined && !/^[0-3]$/.test(value)) {
    throw new Error('OUTLOOK_DELTA_EXPIRED_RESYNC_MAX must be an integer from 0 through 3')
  }
  return { maxExpiredTokenResyncs: value === undefined ? 1 : Number(value) }
}

export function validateGraphDeltaLink(value) {
  let url
  try { url = new URL(value) } catch { throw new Error('Microsoft Graph returned an invalid continuation link') }
  if (url.protocol !== 'https:' || url.hostname !== GRAPH_HOST || url.port || url.username || url.password) {
    throw new Error('Microsoft Graph returned an untrusted continuation link')
  }
  return url.toString()
}

// No $top here: for mail delta it limits the whole walk, not one page, and the
// rest of the inbox is then never handed over (#257). The page size goes in a header.
function initialDeltaUrl(mailbox) {
  const selectFields = OUTLOOK_MESSAGE_FIELDS.join(',')
  return `${GRAPH_BASE}/users/${encodeURIComponent(mailbox)}/mailFolders/inbox/messages/delta?$select=${selectFields}`
}

function isExpiredDeltaResponse(response) {
  return response.status === 410
}

/** @param {WorkerRuntime} ctx */
async function fetchGraphDeltaPage(ctx, accessToken, url) {
  const trustedUrl = validateGraphDeltaLink(url)
  const res = await upstreamFetch(ctx, 'Microsoft Graph mail delta', trustedUrl, { headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', Prefer: `odata.maxpagesize=${OUTLOOK_PAGE_SIZE}` } }, { timeoutMs: ctx.settings.upstream.GRAPH_FETCH_TIMEOUT_MS, retryTransient: true })
  if (!res.ok) {
    /** @type {Error & { status?: number, expiredDeltaToken?: boolean }} */
    const error = new Error(`Microsoft Graph mail delta failed: HTTP ${res.status}`)
    error.status = res.status
    error.expiredDeltaToken = isExpiredDeltaResponse(res)
    throw error
  }
  return res.json()
}

/** @param {WorkerRuntime} ctx */
async function loadOutlookCursor(ctx, cursorKey) {
  return ctx.boundaries.graphCursorStore.load(cursorKey)
}

/** @param {WorkerRuntime} ctx */
async function saveOutlookCursor(ctx, { cursorKey, mailbox, deltaLink, expectedVersion }) {
  return ctx.boundaries.graphCursorStore.save({ cursorKey, mailbox, deltaLink, expectedVersion })
}

// `gated` keeps purely internal mail out of the CRM. This is an INTERIM rule:
// per shared-db docs/business-rules/email-capture-and-program-linkage.md, once a
// message can be linked to a program by subject-line data that linkage decides
// capture and overrides this test, because internal-only mail belonging to a
// program is worth keeping. When that lands, evaluate program linkage BEFORE
// this check — filtering here first would discard exactly the mail it is meant
// to keep.
/** @param {WorkerRuntime} ctx */
async function processOutlookMessage(ctx, message, { gated, mailbox }) {
  if (message['@removed']) return 'tombstone'
  if (!message.id) throw new Error('Microsoft Graph returned a mail change without an id')
  if (await isStoredOutlookMessage(() => ctx.crm('email_message'), message, mailbox)) return 'duplicate'
  const addresses = participantAddresses(message)
  if (gated && !addresses.some((addr) => !addr.endsWith(`@${INTERNAL_DOMAIN}`))) return 'gated'
  const bodyText = messageText(message)
  const route = await normalizeRoute(ctx, await routeEmail(ctx, { subject: message.subject || '', bodyText, addresses, sender: message.from?.emailAddress?.address, displayNames: displayNameMap(message) }))
  const detected = extractOrderNumbers(bodyText, await orderPatternsFor(ctx, route.retailer), route.retailer)
  must(await ctx.crm('email_message').insert({
    subject: message.subject || '(no subject)',
    sender: message.from?.emailAddress?.address || '',
    recipients: [...(message.toRecipients || []), ...(message.ccRecipients || [])].map((r) => r.emailAddress?.address).filter(Boolean).join(', '),
    received_at: message.receivedDateTime || null,
    body_preview: message.bodyPreview || '',
    outlook_message_id: message.id,
    detected_so_numbers: detected.soNumbers.join(', '),
    detected_po_numbers: detected.poNumbers.join(', '),
    external_id: message.id,
    external_source: 'outlook',
    ...outlookIdentity(message, mailbox),
    ...routeColumns(route),
  }))
  if (route.opportunity) await updateOpportunitySummary(ctx, route.opportunity)
  return 'created'
}

function freshOutlookCounts() {
  return { pages: 0, fetched: 0, created: 0, duplicate: 0, tombstone: 0, gated: 0, quarantined: 0 }
}

function clampQuarantineError(error) {
  return String(error || '').slice(0, OUTLOOK_QUARANTINE_ERROR_MAX)
}

// Durable per-message failure tracking for Outlook ingest. Attempt counts must
// survive run restarts, and no database contract exists for them, so they live
// in one JSON state file (OUTLOOK_QUARANTINE_FILE, default below): an
// `attempts` map (message id -> count/mailbox/error/updatedAt) and a
// `quarantined` map (message id -> mailbox/error/quarantinedAt). A missing file
// is a normal first run and starts empty; any other read or parse failure
// throws so the run fails loudly instead of silently forgetting quarantine
// history. Quarantine keeps the attempt count, so a message that still fails
// when a full rebuild replays it is re-quarantined immediately instead of
// blocking the mailbox for another three runs.
export function createOutlookFailureStore({ file = DEFAULT_OUTLOOK_QUARANTINE_FILE, now = () => new Date().toISOString() } = {}) {
  let state = null
  const load = () => {
    if (state) return state
    let raw
    try {
      raw = readFileSync(file, 'utf8')
    } catch (error) {
      if (error?.code === 'ENOENT') {
        state = { version: 1, attempts: {}, quarantined: {} }
        return state
      }
      throw error
    }
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch { parsed = null }
    const validMap = (value) => value === undefined || value === null || (typeof value === 'object' && !Array.isArray(value))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !validMap(parsed.attempts) || !validMap(parsed.quarantined)) {
      throw new Error(`Outlook quarantine state file ${file} is unreadable; fix or remove it before the next ingest run`)
    }
    state = { version: 1, attempts: parsed.attempts || {}, quarantined: parsed.quarantined || {} }
    return state
  }
  const persist = () => writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 })
  return {
    recordFailure: async ({ messageId, mailbox, error }) => {
      const current = load()
      const previous = Math.max(0, Math.trunc(Number(current.attempts[messageId]?.count)) || 0)
      const count = previous + 1
      current.attempts[messageId] = { count, mailbox, error: clampQuarantineError(error), updatedAt: now() }
      persist()
      return count
    },
    quarantine: async ({ messageId, mailbox, error }) => {
      const current = load()
      current.quarantined[messageId] = { mailbox, error: clampQuarantineError(error), quarantinedAt: now() }
      persist()
    },
    clear: async (messageId) => {
      const current = load()
      if (!(messageId in current.attempts) && !(messageId in current.quarantined)) return
      delete current.attempts[messageId]
      delete current.quarantined[messageId]
      persist()
    },
  }
}

export async function runOutlookDeltaSync({
  accessToken,
  mailbox,
  cursor,
  fetchPage,
  processMessage,
  saveCursor,
  reloadCursor,
  failureStore = null,
  maxExpiredTokenResyncs = 1,
  maxConcurrencyRetries = OUTLOOK_CURSOR_CONCURRENCY_RETRY_MAX,
  warn = (event, fields) => log('warn', event, fields),
}) {
  let url = validateGraphDeltaLink(cursor?.delta_link || initialDeltaUrl(mailbox))
  let expectedVersion = cursor?.version || null
  let expiredResyncs = 0
  let concurrencyRetries = 0
  let counts = freshOutlookCounts()

  // One bad message must not block a mailbox indefinitely. Each failure is
  // counted in the durable failure store; before the limit the run still
  // aborts (the cursor stays put and the next run retries the message), and at
  // the limit the message is quarantined — recorded, loudly logged, and
  // skipped — so the cursor can advance and ingestion keeps flowing. Without a
  // failure store the original contract holds: any failure aborts the run.
  const processMessageGuarded = async (message) => {
    let result
    try {
      result = await processMessage(message)
    } catch (error) {
      if (!failureStore || !message?.id) throw error
      const messageId = String(message.id)
      const description = error?.message || String(error)
      const attempts = await failureStore.recordFailure({ messageId, mailbox, error: description })
      if (attempts < OUTLOOK_MESSAGE_FAILURE_LIMIT) throw error
      await failureStore.quarantine({ messageId, mailbox, error: description })
      warn('outlook_message_quarantined', { messageId, attempts, ...errorFields(error) })
      return 'quarantined'
    }
    if (failureStore && message?.id) await failureStore.clear(String(message.id))
    return result
  }

  // Checkpoint and final saves share the same compare-and-set: a P0001
  // refusal means another worker moved the cursor, and the whole walk replays
  // from the reloaded state with fresh operator totals.
  const saveCursorWithCas = async (link) => {
    try {
      return { saved: await saveCursor({ deltaLink: link, expectedVersion }) }
    } catch (error) {
      if (error?.code !== 'P0001' || !reloadCursor || concurrencyRetries >= maxConcurrencyRetries) {
        if (error?.code === 'P0001') throw new Error('Outlook cursor concurrency retry limit exhausted', { cause: error })
        throw error
      }
      return { refused: error }
    }
  }
  const replayFromReloadedCursor = async () => {
    concurrencyRetries += 1
    warn('outlook_cursor_moved_replaying', { retry: concurrencyRetries, maxRetries: maxConcurrencyRetries })
    const current = await reloadCursor()
    url = validateGraphDeltaLink(current?.delta_link || initialDeltaUrl(mailbox))
    expectedVersion = current?.version || null
    counts = freshOutlookCounts()
  }

  while (true) {
    let page
    try {
      page = await fetchPage(accessToken, url)
    } catch (error) {
      if (!error?.expiredDeltaToken || expiredResyncs >= maxExpiredTokenResyncs) throw error
      expiredResyncs += 1
      warn('outlook_cursor_expired_rebuilding', { rebuild: expiredResyncs, maxRebuilds: maxExpiredTokenResyncs })
      url = initialDeltaUrl(mailbox)
      counts = freshOutlookCounts()
      continue
    }
    counts.pages += 1
    const messages = Array.isArray(page.value) ? page.value : []
    counts.fetched += messages.length
    for (const message of messages) {
      const result = await processMessageGuarded(message)
      if (!Object.hasOwn(counts, result)) throw new Error('Outlook message processor returned an unknown result')
      counts[result] += 1
    }
    if (page['@odata.nextLink']) {
      url = validateGraphDeltaLink(page['@odata.nextLink'])
      // Checkpoint after each completed page: a run killed mid-walk (the
      // systemd unit caps it at 10 minutes) resumes at the next unread page
      // instead of restarting the whole backlog from the pre-walk cursor.
      // Saving the continuation link here keeps the database contract's
      // ordering — every message on every completed page is already persisted,
      // and inserts are idempotent on the Graph message id, so replaying a
      // checkpointed page is harmless.
      const checkpoint = await saveCursorWithCas(url)
      if (checkpoint.refused) {
        await replayFromReloadedCursor()
        continue
      }
      expectedVersion = checkpoint.saved?.version || expectedVersion
      if (checkpoint.saved?.advanced !== true) warn('outlook_cursor_no_progress')
      continue
    }
    if (!page['@odata.deltaLink']) throw new Error('Microsoft Graph delta response ended without a delta link')
    const deltaLink = validateGraphDeltaLink(page['@odata.deltaLink'])
    const outcome = await saveCursorWithCas(deltaLink)
    if (outcome.refused) {
      await replayFromReloadedCursor()
      continue
    }
    const saved = outcome.saved
    if (saved?.advanced !== true) warn('outlook_cursor_no_progress')
    return { ...counts, cursorAdvanced: saved?.advanced === true, cursorVersion: saved?.version || null }
  }
}

// Mailboxes to ingest. OUTLOOK_MAILBOXES is required for the outlook-ingest
// command and takes a comma-separated list so a new salesperson is an env
// change, not a code change; OUTLOOK_MAILBOX stays supported for the original
// single-mailbox setup. There is deliberately no default: a job that reads
// someone's mail must be told whose. Each mailbox keeps its own delta cursor,
// so one failing mailbox cannot rewind another.
export function resolveOutlookMailboxes(env = {}) {
  const raw = env.OUTLOOK_MAILBOXES || env.OUTLOOK_MAILBOX || ''
  const seen = new Set()
  for (const entry of String(raw).split(',')) {
    const mailbox = entry.trim().toLowerCase()
    if (mailbox) seen.add(mailbox)
  }
  return [...seen]
}

/** @param {WorkerRuntime} ctx */
export async function outlookIngest(ctx) {
  const mailboxes = resolveOutlookMailboxes(ctx.env)
  let failures = 0
  for (const [index, mailbox] of mailboxes.entries()) {
    // The log names a mailbox by its place in OUTLOOK_MAILBOXES, never by address.
    const place = { mailbox: index + 1, mailboxes: mailboxes.length }
    try {
      await outlookIngestMailbox(ctx, mailbox, place)
    } catch (error) {
      failures += 1
      log('error', 'outlook_mailbox_failed', { ...place, ...errorFields(error) })
    }
  }
  if (failures) throw new Error(`outlook-ingest: ${failures}/${mailboxes.length} mailboxes failed`)
}

/** @param {WorkerRuntime} ctx */
async function outlookIngestMailbox(ctx, mailbox, place) {
  const gated = ctx.env.OUTLOOK_GATED === 'true'
  const { maxExpiredTokenResyncs } = resolveOutlookDeltaSettings(ctx.env)
  const failureStore = createOutlookFailureStore({ file: ctx.env.OUTLOOK_QUARANTINE_FILE?.trim() || DEFAULT_OUTLOOK_QUARANTINE_FILE })
  const token = await graphToken(ctx)
  const cursorKey = outlookCursorKey(mailbox)
  const cursor = await loadOutlookCursor(ctx, cursorKey)
  const result = await runOutlookDeltaSync({
    accessToken: token,
    mailbox,
    cursor,
    fetchPage: (accessToken, url) => fetchGraphDeltaPage(ctx, accessToken, url),
    processMessage: (message) => processOutlookMessage(ctx, message, { gated, mailbox }),
    saveCursor: ({ deltaLink, expectedVersion }) => saveOutlookCursor(ctx, { cursorKey, mailbox, deltaLink, expectedVersion }),
    reloadCursor: () => loadOutlookCursor(ctx, cursorKey),
    failureStore,
    maxExpiredTokenResyncs,
    warn: (event, fields) => log('warn', event, { ...place, ...fields }),
  })
  const { created, duplicate, tombstone, gated: held, quarantined, fetched, pages } = result
  log('info', 'outlook_mailbox_done', {
    ...place, created, duplicate, tombstone, gated: held, quarantined, fetched, pages,
    message: `outlook-ingest: mailbox ${place.mailbox} of ${place.mailboxes}: ${created} created, ${duplicate} duplicates, ${tombstone} tombstones, ${held} gated, ${quarantined} quarantined, ${fetched} fetched across ${pages} pages; cursor saved`,
  })
}
