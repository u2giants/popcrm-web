import { timingSafeEqual } from 'node:crypto'
import { log } from './log.mjs'

export const PROVIDER_RULES_UNAVAILABLE = 'provider_rules_unavailable'

const STATUS_PRIORITY = {
  UNROUTED: 0,
  CUSTOMER_EMAIL_NO_COMPANY: 0,
  COMPANY_ONLY: 1,
  COMPANY_DEPT: 2,
  ROUTED: 3,
  SKIPPED: -1,
}

export function extractAddresses(text) {
  const matches = String(text || '').match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || []
  return [...new Set(matches)].map((address) => address.toLowerCase())
}

export function routingImproves(currentStatus, next, currentRetailer) {
  const currentPriority = STATUS_PRIORITY[currentStatus] ?? 0
  const nextPriority = STATUS_PRIORITY[next.routing_status] ?? 0
  if (nextPriority > currentPriority) return true
  return nextPriority === currentPriority &&
    nextPriority > 0 &&
    Boolean(next.retailer) &&
    next.retailer !== currentRetailer
}

// A manual assignment is a person's decision. Reroute never changes it.
export function mayReroute(row, route) {
  if (row.routing_method === 'MANUAL') return false
  return routingImproves(row.routing_status, route, row.company_id)
}

export async function isValidFirefliesSignature(rawBody, signature, secret) {
  if (typeof secret !== 'string' || !secret.trim()) return false
  if (typeof signature !== 'string' || !signature.trim()) return false
  const match = signature.trim().match(/^(?:sha256=)?([0-9a-f]{64})$/i)
  if (!match) return false

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const bytes = Buffer.isBuffer(rawBody)
    ? rawBody
    : new TextEncoder().encode(String(rawBody ?? ''))
  const buffer = await crypto.subtle.sign('HMAC', key, bytes)
  const expected = Buffer.from(buffer)
  const received = Buffer.from(match[1], 'hex')
  return received.length === expected.length && timingSafeEqual(received, expected)
}

/** @returns {{ error?: string, skipped?: string, event?: string, meetingId?: string, transcript?: any, version?: 'v1' | 'v2' }} */
export function normalizeFirefliesWebhookPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { error: 'invalid_payload' }
  }

  const isV2 = typeof payload.event === 'string'
  if (isV2) {
    const event = typeof payload.event === 'string' ? payload.event.trim() : ''
    const meetingId = typeof payload.meeting_id === 'string' ? payload.meeting_id.trim() : ''
    if (!event || !meetingId) return { error: 'invalid_payload' }
    if (event !== 'meeting.transcribed') {
      return { skipped: 'unsupported_event', event, version: 'v2' }
    }
    return { meetingId, event, version: 'v2' }
  }

  const meetingId = typeof payload.meetingId === 'string'
    ? payload.meetingId.trim()
    : (typeof payload.meeting_id === 'string'
        ? payload.meeting_id.trim()
        : (typeof payload.transcript?.id === 'string' ? payload.transcript.id.trim() : ''))
  if (!meetingId) return { error: 'invalid_payload' }
  return {
    meetingId,
    transcript: payload.transcript?.id ? payload.transcript : undefined,
    event: typeof payload.eventType === 'string' ? payload.eventType.trim() : undefined,
    version: 'v1',
  }
}

const COMMAND_REQUIRED_ENV = {
  'fireflies-server': ['FIREFLIES_WEBHOOK_SECRET', 'FIREFLIES_API_KEY', 'OPENROUTER_API_KEY'],
  'fireflies-import': ['FIREFLIES_API_KEY', 'OPENROUTER_API_KEY'],
  summarize: ['OPENROUTER_API_KEY'],
  'outlook-ingest': ['OUTLOOK_MAILBOXES'],
}

const BODY_LIMIT_DEFAULTS = {
  OPPORTUNITY_CHAT_MAX_BODY_BYTES: 65_536,
  FIREFLIES_MAX_BODY_BYTES: 1_048_576,
}

const UPSTREAM_DEFAULTS = {
  GRAPH_FETCH_TIMEOUT_MS: 30_000,
  OPENROUTER_FETCH_TIMEOUT_MS: 60_000,
  FIREFLIES_FETCH_TIMEOUT_MS: 30_000,
  SCALEDOWN_FETCH_TIMEOUT_MS: 30_000,
  UPSTREAM_MAX_ATTEMPTS: 3,
  UPSTREAM_RETRY_BASE_DELAY_MS: 250,
  UPSTREAM_RETRY_MAX_DELAY_MS: 2_000,
  UPSTREAM_RETRY_WAIT_BUDGET_MS: 120_000,
}

export function parsePositiveIntegerSetting(name, value, defaultValue) {
  if (value === undefined || value === '') return defaultValue
  if (!/^[1-9]\d*$/.test(String(value))) {
    throw new Error(`${name} must be a positive integer`)
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed)) throw new Error(`${name} must be a positive integer`)
  return parsed
}

/** @returns {{ opportunityChat: number, fireflies: number }} */
export function resolveHttpBodyLimits(env = process.env) {
  return {
    opportunityChat: parsePositiveIntegerSetting(
      'OPPORTUNITY_CHAT_MAX_BODY_BYTES',
      env.OPPORTUNITY_CHAT_MAX_BODY_BYTES,
      BODY_LIMIT_DEFAULTS.OPPORTUNITY_CHAT_MAX_BODY_BYTES,
    ),
    fireflies: parsePositiveIntegerSetting(
      'FIREFLIES_MAX_BODY_BYTES',
      env.FIREFLIES_MAX_BODY_BYTES,
      BODY_LIMIT_DEFAULTS.FIREFLIES_MAX_BODY_BYTES,
    ),
  }
}

/** @returns {Record<keyof typeof UPSTREAM_DEFAULTS, number>} */
export function resolveUpstreamSettings(env = process.env) {
  const settings = /** @type {Record<keyof typeof UPSTREAM_DEFAULTS, number>} */ ({})
  for (const [name, defaultValue] of Object.entries(UPSTREAM_DEFAULTS)) {
    settings[name] = parsePositiveIntegerSetting(name, env[name], defaultValue)
  }
  if (settings.UPSTREAM_RETRY_MAX_DELAY_MS < settings.UPSTREAM_RETRY_BASE_DELAY_MS) {
    throw new Error('UPSTREAM_RETRY_MAX_DELAY_MS must be greater than or equal to UPSTREAM_RETRY_BASE_DELAY_MS')
  }
  return settings
}

// 'browser' (publishable or old anon), 'server' (secret or old service_role), or
// undefined when the text does not say.
function supabaseKeyKind(key) {
  if (key.startsWith('sb_publishable_')) return 'browser'
  if (key.startsWith('sb_secret_')) return 'server'
  if (!key.startsWith('eyJ')) return undefined
  try {
    const { role } = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8'))
    return { anon: 'browser', service_role: 'server' }[role]
  } catch {
    return undefined
  }
}

// The keys this worker uses: `serverKey` for its own work and `publishableKey` for
// requests made for a signed-in person. A blank setting counts as not set. Until
// SUPABASE_PUBLISHABLE_KEY is set, those requests keep using the server key.
// Errors name the setting, never its value.
/** @returns {{ serverKey: string | undefined, publishableKey: string | undefined }} */
export function resolveSupabaseKeys(env = process.env) {
  const read = (name) => (typeof env[name] === 'string' ? env[name].trim() : '')
  const serverKey = read('SUPABASE_SECRET_KEY') || undefined
  if (serverKey && supabaseKeyKind(serverKey) === 'browser') {
    throw new Error(`SUPABASE_SECRET_KEY holds a Supabase browser key, which cannot do the worker's jobs. Use this app's secret key.`)
  }
  const publishableKey = read('SUPABASE_PUBLISHABLE_KEY')
  if (publishableKey && supabaseKeyKind(publishableKey) === 'server') {
    throw new Error('SUPABASE_PUBLISHABLE_KEY holds a Supabase server key. Use the publishable key.')
  }
  return { serverKey, publishableKey: publishableKey || serverKey }
}

export function validateCommandEnvironment(command, env = process.env) {
  const { serverKey } = resolveSupabaseKeys(env)
  const missing = ['SUPABASE_URL', ...(COMMAND_REQUIRED_ENV[command] || [])]
    .filter((name) => typeof env[name] !== 'string' || !env[name].trim())
  if (!serverKey) missing.push('SUPABASE_SECRET_KEY')
  if (missing.length) throw new Error(`${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} required`)
  resolveUpstreamSettings(env)
  if (command === 'fireflies-server') resolveHttpBodyLimits(env)
}

const TRANSIENT_HTTP_STATUSES = new Set([408, 429, 500, 502, 503, 504])
const TRANSIENT_NETWORK_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_SOCKET'])
// "Slow down" statuses whose Retry-After header (delay-seconds or HTTP-date)
// is honoured instead of the exponential guess, capped per wait.
const RETRY_AFTER_STATUSES = new Set([429, 503])
const RETRY_AFTER_MAX_WAIT_MS = 60_000

// Retry-After: a positive integer is seconds; anything else must parse as an
// HTTP-date. Returns the requested delay in ms, or null when absent/malformed.
function parseRetryAfterMs(headerValue, nowMs) {
  const value = String(headerValue ?? '').trim()
  if (!value) return null
  if (/^\d+$/.test(value)) return Number(value) * 1000
  const at = Date.parse(value)
  if (Number.isNaN(at)) return null
  return Math.max(0, at - nowMs)
}

export class UpstreamRequestError extends Error {
  constructor(operation, attempts, status, cause) {
    super(`${operation} failed after ${attempts} attempt${attempts === 1 ? '' : 's'}${status ? ` (HTTP ${status})` : ''}`)
    this.name = 'UpstreamRequestError'
    this.operation = operation
    this.attempts = attempts
    this.status = status
    this.cause = cause
  }
}

function sleep(delayMs) {
  return new Promise((resolve) => setTimeout(resolve, delayMs))
}

// The response handed to callers keeps the fetch's AbortController alive for
// body reads: every body-consuming method re-arms the same deadline that
// covered the headers, so a stalled download aborts instead of hanging the
// run past its stated time limit (workers/README.md). Non-body properties
// pass straight through.
/**
 * @returns {Pick<Response, 'ok' | 'status' | 'headers' | 'body'> & Record<'json' | 'text' | 'arrayBuffer' | 'blob' | 'formData' | 'bytes', () => Promise<any>>}
 */
function withBodyDeadline(response, { operation, timeoutMs, controller }) {
  const readUnderDeadline = async (method) => {
    const timer = setTimeout(() => {
      controller.abort(new DOMException(`${operation} body timed out`, 'TimeoutError'))
    }, timeoutMs)
    try {
      return await response[method]()
    } finally {
      clearTimeout(timer)
    }
  }
  return {
    ok: response.ok,
    status: response.status,
    headers: response.headers,
    get body() {
      return response.body
    },
    json: () => readUnderDeadline('json'),
    text: () => readUnderDeadline('text'),
    arrayBuffer: () => readUnderDeadline('arrayBuffer'),
    blob: () => readUnderDeadline('blob'),
    formData: () => readUnderDeadline('formData'),
    bytes: () => readUnderDeadline('bytes'),
  }
}

export async function fetchWithPolicy(fetchImpl, url, init = {}, options = {}) {
  const {
    operation,
    timeoutMs,
    maxAttempts = 1,
    retryTransient = false,
    baseDelayMs = 250,
    maxDelayMs = 2_000,
    retryWaitBudgetMs = 120_000,
    random = Math.random,
    wait = sleep,
    now = Date.now,
  } = options
  if (typeof fetchImpl !== 'function') throw new Error('fetchImpl must be a function')
  if (typeof operation !== 'string' || !operation.trim()) throw new Error('operation is required')
  for (const [name, value] of Object.entries({ timeoutMs, maxAttempts, baseDelayMs, maxDelayMs, retryWaitBudgetMs })) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`)
  }

  let lastStatus
  let lastError
  let remainingRetryWaitMs = retryWaitBudgetMs
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController()
    let timedOut = false
    const onCallerAbort = () => controller.abort(init.signal?.reason)
    if (init.signal?.aborted) onCallerAbort()
    else init.signal?.addEventListener?.('abort', onCallerAbort, { once: true })
    const timeout = setTimeout(() => {
      timedOut = true
      controller.abort(new DOMException(`${operation} timed out`, 'TimeoutError'))
    }, timeoutMs)
    let retryAfterMs = null
    try {
      const response = await fetchImpl(url, { ...init, signal: controller.signal })
      lastStatus = response.status
      if (!retryTransient || !TRANSIENT_HTTP_STATUSES.has(response.status)) {
        return withBodyDeadline(response, { operation, timeoutMs, controller })
      }
      if (RETRY_AFTER_STATUSES.has(response.status)) {
        retryAfterMs = parseRetryAfterMs(response.headers?.get?.('retry-after'), now())
      }
      if (attempt === maxAttempts) {
        await response.body?.cancel?.().catch?.(() => {})
        throw new UpstreamRequestError(operation, attempt, response.status)
      }
      await response.body?.cancel?.().catch?.(() => {})
    } catch (error) {
      if (error instanceof UpstreamRequestError) throw error
      lastError = error
      const transientNetworkError = timedOut || error?.name === 'TimeoutError' || error?.name === 'AbortError' || error instanceof TypeError || TRANSIENT_NETWORK_CODES.has(error?.code)
      if (init.signal?.aborted || !retryTransient || !transientNetworkError || attempt === maxAttempts) {
        throw new UpstreamRequestError(operation, attempt, undefined, error)
      }
    } finally {
      clearTimeout(timeout)
      init.signal?.removeEventListener?.('abort', onCallerAbort)
    }

    let delayMs
    if (retryAfterMs !== null) {
      // The upstream service said how long to wait: honour it, capped per
      // wait and by the remaining retry budget so the run still ends on time.
      delayMs = Math.min(retryAfterMs, RETRY_AFTER_MAX_WAIT_MS)
      if (delayMs > remainingRetryWaitMs) {
        throw new UpstreamRequestError(operation, attempt, lastStatus)
      }
      remainingRetryWaitMs -= delayMs
    } else {
      const exponential = Math.min(maxDelayMs, baseDelayMs * (2 ** (attempt - 1)))
      delayMs = Math.max(1, Math.round(exponential * (0.5 + random() * 0.5)))
    }
    await wait(delayMs)
  }
  throw new UpstreamRequestError(operation, maxAttempts, lastStatus, lastError)
}

export class HttpBodyError extends Error {
  constructor(status, code) {
    super(code)
    this.name = 'HttpBodyError'
    this.status = status
    this.code = code
  }
}

/**
 * @param {any} request
 * @param {{ maxBytes?: number, beforeParse?: (rawBody: Buffer) => void | Promise<void> }} [options]
 * @returns {Promise<{ rawBody: Buffer, body: any }>}
 */
export function readJsonBody(request, { maxBytes, beforeParse } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new Error('maxBytes must be a positive integer')
  }

  return new Promise((resolve, reject) => {
    const chunks = []
    let bytes = 0
    let settled = false

    const cleanup = () => {
      request.removeListener('data', onData)
      request.removeListener('end', onEnd)
      request.removeListener('aborted', onAborted)
      request.removeListener('error', onError)
    }
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      cleanup()
      fn(value)
    }
    const fail = (status, code) => {
      if (settled) return
      request.pause?.()
      // IncomingMessage can emit a late transport error after an abort or
      // early 413 response. Keep one inert listener so that event cannot
      // become an uncaught exception after the active reader is cleaned up.
      request.once('error', () => {})
      finish(reject, new HttpBodyError(status, code))
    }
    const onData = (chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += buffer.length
      if (bytes > maxBytes) {
        fail(413, 'payload_too_large')
        return
      }
      chunks.push(buffer)
    }
    const onEnd = async () => {
      const rawBody = Buffer.concat(chunks, bytes)
      try {
        await beforeParse?.(rawBody)
      } catch (error) {
        finish(reject, error)
        return
      }
      let body
      try {
        body = JSON.parse(rawBody.length ? rawBody.toString('utf8') : '{}')
      } catch {
        fail(400, 'invalid_json')
        return
      }
      finish(resolve, { rawBody, body })
    }
    const onAborted = () => fail(400, 'request_aborted')
    const onError = () => fail(400, 'request_error')

    request.on('data', onData)
    request.once('end', onEnd)
    request.once('aborted', onAborted)
    request.once('error', onError)
  })
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** @returns {Promise<{ status: number, error?: string, userId?: string, profileId?: string }>} */
export async function authorizeCrmUser(token, { verifyToken, loadProfile }) {
  if (!token) return { status: 401, error: 'unauthorized' }
  const user = await verifyToken(token)
  if (!user?.id) return { status: 401, error: 'unauthorized' }

  const profile = await loadProfile(token)
  const roles = Array.isArray(profile?.roles) ? profile.roles : []
  const authorized = profile?.auth_user_id === user.id &&
    profile?.status === 'active' &&
    (profile?.crm_access === true || roles.includes('administrator'))

  if (!authorized) return { status: 403, error: 'forbidden', userId: user.id }
  return { status: 200, userId: user.id, profileId: profile.id }
}

/** @returns {{ error?: string, opportunityId?: string, question?: string }} */
export function parseOpportunityChatPayload(rawBody) {
  let payload
  try {
    payload = JSON.parse(rawBody || '{}')
  } catch {
    return { error: 'invalid_request' }
  }
  const opportunityId = typeof payload?.opportunityId === 'string' ? payload.opportunityId.trim() : ''
  const question = typeof payload?.question === 'string' ? payload.question.trim() : ''
  if (!UUID_PATTERN.test(opportunityId) || !question) return { error: 'invalid_request' }
  return { opportunityId, question }
}

/** @returns {Promise<{ status: number, body: { error?: string, answer?: any } }>} */
export async function handleOpportunityChatRequest({
  authorization,
  rawBody,
  verifyToken,
  loadProfile,
  chat,
  logDenied = /** @type {(details: { status: number, userId: string | null }) => void} */ (() => {}),
}) {
  const token = String(authorization || '').startsWith('Bearer ')
    ? String(authorization).slice(7).trim()
    : ''
  const access = await authorizeCrmUser(token, { verifyToken, loadProfile })
  if (access.status !== 200) {
    logDenied({ status: access.status, userId: access.userId || null })
    return { status: access.status, body: { error: access.error } }
  }

  const payload = parseOpportunityChatPayload(rawBody)
  if (payload.error) return { status: 400, body: { error: payload.error } }

  const answer = await chat(payload.opportunityId, payload.question)
  return { status: 200, body: { answer } }
}

/** @returns {{ name: string, code: string | undefined, status: number | undefined }} */
export function safeWorkerErrorDetails(error) {
  return {
    name: typeof error?.name === 'string' ? error.name : 'Error',
    code: typeof error?.code === 'string' ? error.code : undefined,
    status: Number.isInteger(error?.status) ? error.status : undefined,
  }
}

export function createUserScopedSupabaseClient({
  createClient,
  url,
  publishableKey,
  token,
}) {
  return createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  })
}

/**
 * @param {Parameters<typeof handleOpportunityChatRequest>[0]
 *   & { response: any, headers: Record<string, string>, log?: typeof log }} options
 */
export async function respondToOpportunityChatRequest({
  response,
  headers,
  log: write = log,
  ...request
}) {
  let result
  try {
    result = await handleOpportunityChatRequest(request)
  } catch (error) {
    write('error', 'opportunity_chat_request_failed', safeWorkerErrorDetails(error))
    result = error?.code === PROVIDER_RULES_UNAVAILABLE
      ? { status: 503, body: { error: PROVIDER_RULES_UNAVAILABLE } }
      : { status: 500, body: { error: 'internal_error' } }
  }
  response.writeHead(result.status, headers)
  response.end(JSON.stringify(result.body))
}

/**
 * @typedef {object} GraphCursorStore
 * @property {(cursorKey: string) => Promise<any>} load
 * @property {(cursor: { cursorKey: string, mailbox: string, deltaLink: string, expectedVersion: number | null }) => Promise<any>} save
 */

/**
 * @param {Record<string, any>} [overrides] test doubles
 * @returns {{
 *   fetch: typeof globalThis.fetch,
 *   now: () => number,
 *   readJsonBody: typeof readJsonBody,
 *   validateSignature: typeof isValidFirefliesSignature,
 *   verifyAccess: (client: any, token: string) => Promise<any>,
 *   resolveCrmProfile: (client: any) => Promise<any>,
 *   graphCursorStore: GraphCursorStore,
 * }}
 */
export function createWorkerBoundaries(overrides = {}) {
  return {
    fetch: globalThis.fetch,
    now: () => Date.now(),
    readJsonBody,
    validateSignature: isValidFirefliesSignature,
    verifyAccess: async (client, token) => {
      if (!token) return null
      const { data, error } = await client.auth.getUser(token)
      return error ? null : data?.user || null
    },
    resolveCrmProfile: async (client) => {
      const { data, error } = await client.schema('api').rpc('current_user_profile')
      if (error) throw new Error(`CRM access lookup failed: ${error.message}`)
      return data || null
    },
    graphCursorStore: {
      load: async () => null,
      save: async () => {},
    },
    ...overrides,
  }
}

/**
 * @param {import('../runtime.mjs').WorkerRuntime} ctx
 * @param {string} operation
 * @param {string} url
 * @param {RequestInit} init
 * @param {{ timeoutMs?: number, retryTransient?: boolean }} [options]
 */
export function upstreamFetch(ctx, operation, url, init, { timeoutMs, retryTransient = false } = {}) {
  return fetchWithPolicy(ctx.fetch, url, init, {
    operation,
    timeoutMs,
    retryTransient,
    maxAttempts: retryTransient ? ctx.settings.upstream.UPSTREAM_MAX_ATTEMPTS : 1,
    baseDelayMs: ctx.settings.upstream.UPSTREAM_RETRY_BASE_DELAY_MS,
    maxDelayMs: ctx.settings.upstream.UPSTREAM_RETRY_MAX_DELAY_MS,
    retryWaitBudgetMs: ctx.settings.upstream.UPSTREAM_RETRY_WAIT_BUDGET_MS,
  })
}
