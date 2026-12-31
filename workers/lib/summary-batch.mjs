/**
 * Batch transport for opportunity summaries (owner request 2026-12-12).
 *
 * Summaries are background work, so they go through the provider's batch API
 * (about half price, results within 24 h). Batches run only on the direct
 * provider account: owner rule 2026-12-11 "Haiku Batch never goes to straitly,
 * it stays on anthropic-direct API" — there is no Straitly fallback here.
 *
 * Each `summarize` run first collects finished batches, then submits one new
 * batch only when none of ours is still running. No local state is kept: the
 * provider's batch list is the queue.
 *
 * A failed batch is never passed over (issue #141). The run says why, waits
 * RETRY_PAUSE_MS after the failure before sending the work again, and ends as
 * failed. Exhausted credit is normal waiting, so that run ends normally.
 */

import { isCreditExhausted } from './ai-route.mjs'
import { errorFields, log } from './log.mjs'
import { fetchWithPolicy } from './worker-foundation.mjs'

const OPENAI = 'https://api.openai.com/v1'
const ANTHROPIC = 'https://api.anthropic.com/v1'
export const SUMMARY_BATCH_KIND = 'popcrm-opportunity-summary'
const CUSTOM_PREFIX = 'sum_'
const REQUEST_TIMEOUT_MS = 60_000
const RETRY_PAUSE_MS = 30 * 60 * 1000

export const customIdFor = (opportunityId) => `${CUSTOM_PREFIX}${opportunityId}`
export const opportunityIdOf = (customId) => (String(customId).startsWith(CUSTOM_PREFIX) ? String(customId).slice(CUSTOM_PREFIX.length) : null)

/** The caller's fetch with a time limit on the answer and on its body. */
const timed = (fetchImpl) => (url, init) => fetchWithPolicy(fetchImpl, url, init, { operation: 'summary batch request', timeoutMs: REQUEST_TIMEOUT_MS })

async function ok(res, what) {
  if (res.ok) return res
  const detail = (await res.text().catch(() => '')).slice(0, 300)
  throw new Error(`${what} failed: HTTP ${res.status} ${detail}`)
}

/**
 * One row per line. A line that cannot be read becomes a failed row, so it
 * never loses the others.
 * @returns {BatchRow[]}
 */
function parseRows(text, toRow) {
  return String(text).split('\n').filter((line) => line.trim()).map((line) => {
    try { return toRow(JSON.parse(line)) } catch { return { customId: null, content: null, error: 'unreadable result line' } }
  })
}

const describeError = (error) => [error?.code ?? error?.type, error?.message].filter(Boolean).join(': ') || null

/**
 * Reads a provider list page by page until a whole page is older than `since`.
 * `cursor` is the provider's name for its next-page marker.
 */
async function listPages({ get, url, cursor, createdAt, since, what }) {
  const all = []
  let after = null
  for (;;) {
    const page = await (await ok(await get(`${url}?limit=100${after ? `&${cursor}=${encodeURIComponent(after)}` : ''}`), what)).json()
    const data = page.data ?? []
    all.push(...data)
    if (!page.has_more || (data.length && data.every((b) => createdAt(b) < since))) return all
    const next = page.last_id ?? data.at(-1)?.id
    if (!next || next === after) throw new Error(`${what} failed: more pages but no next-page marker`)
    after = next
  }
}

/**
 * `finished` means there are results to read; a failed batch can have some too.
 * @typedef {{ customId: string, messages: { role: string, content: string }[], responseFormat?: any }} BatchRequest
 * @typedef {{ id: string, createdAt: number, running: boolean, finished: boolean, failed?: boolean, endedAt?: number, reason?: string | null, raw?: any }} Batch
 * @typedef {{ customId: string | null, content: string | null, error: string | null }} BatchRow
 * @typedef {object} BatchClient
 * @property {string} provider
 * @property {(requests: BatchRequest[], model: string, extraBody?: Record<string, any>) => Promise<string>} submit
 * @property {(since: number) => Promise<Batch[]>} list
 * @property {(batch: Batch) => Promise<BatchRow[]>} results
 */

/**
 * OpenAI Batch API on /v1/chat/completions.
 * @returns {BatchClient}
 */
export function openAiBatchClient({ key, fetchImpl = globalThis.fetch }) {
  const auth = { Authorization: `Bearer ${key}` }
  const send = timed(fetchImpl)
  return {
    provider: 'openai-direct',
    async submit(requests, model, extraBody = {}) {
      const jsonl = requests.map(({ customId, messages, responseFormat }) => JSON.stringify({
        custom_id: customId, method: 'POST', url: '/v1/chat/completions',
        body: { model, messages, ...(responseFormat ? { response_format: responseFormat } : {}), ...extraBody },
      })).join('\n')
      const form = new FormData()
      form.append('purpose', 'batch')
      form.append('file', new Blob([jsonl], { type: 'application/jsonl' }), 'popcrm-summaries.jsonl')
      const file = await (await ok(await send(`${OPENAI}/files`, { method: 'POST', headers: auth, body: form }), 'OpenAI batch file upload')).json()
      const batch = await (await ok(await send(`${OPENAI}/batches`, {
        method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ input_file_id: file.id, endpoint: '/v1/chat/completions', completion_window: '24h', metadata: { kind: SUMMARY_BATCH_KIND } }),
      }), 'OpenAI batch create')).json()
      return batch.id
    },
    async list(since) {
      const data = await listPages({
        get: (url) => send(url, { headers: auth }), url: `${OPENAI}/batches`, cursor: 'after',
        createdAt: (b) => b.created_at * 1000, since, what: 'OpenAI batch list',
      })
      return data.filter((b) => b.metadata?.kind === SUMMARY_BATCH_KIND).map((b) => {
        const running = ['validating', 'in_progress', 'finalizing', 'cancelling'].includes(b.status)
        // Completed without an output file means that every line failed.
        const failed = !running && (b.status !== 'completed' || !b.output_file_id)
        const endedAt = b.failed_at ?? b.expired_at ?? b.cancelled_at ?? b.completed_at
        return {
          id: b.id,
          createdAt: b.created_at * 1000,
          running,
          finished: !running && !!(b.output_file_id || b.error_file_id),
          failed,
          endedAt: endedAt ? endedAt * 1000 : undefined,
          reason: failed ? describeError(b.errors?.data?.[0]) ?? (b.status === 'completed' ? null : `batch ${b.status}`) : null,
          raw: b,
        }
      })
    },
    async results(batch) {
      const rows = []
      // Failed lines are in a file of their own.
      for (const fileId of [batch.raw.output_file_id, batch.raw.error_file_id].filter(Boolean)) {
        const res = await ok(await send(`${OPENAI}/files/${fileId}/content`, { headers: auth }), 'OpenAI batch results')
        rows.push(...parseRows(await res.text(), (line) => {
          const good = line.response?.status_code === 200
          return {
            customId: line.custom_id,
            content: good ? line.response.body?.choices?.[0]?.message?.content ?? null : null,
            error: describeError(line.error) ?? (good ? null : describeError(line.response?.body?.error) ?? `HTTP ${line.response?.status_code}`),
          }
        }))
      }
      return rows
    },
  }
}

/**
 * Anthropic Message Batches API. The CRM key is CRM-only, so every batch on it is ours.
 * @returns {BatchClient}
 */
export function anthropicBatchClient({ key, fetchImpl = globalThis.fetch }) {
  const headers = { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
  const send = timed(fetchImpl)
  return {
    provider: 'anthropic-direct',
    async submit(requests, model) {
      const body = {
        requests: requests.map(({ customId, messages }) => ({
          custom_id: customId,
          params: {
            model,
            max_tokens: 4096,
            system: messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n'),
            messages: messages.filter((m) => m.role !== 'system'),
          },
        })),
      }
      const batch = await (await ok(await send(`${ANTHROPIC}/messages/batches`, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }), 'Anthropic batch create')).json()
      return batch.id
    },
    async list(since) {
      const data = await listPages({
        get: (url) => send(url, { headers }), url: `${ANTHROPIC}/messages/batches`, cursor: 'after_id',
        createdAt: (b) => Date.parse(b.created_at), since, what: 'Anthropic batch list',
      })
      return data.map((b) => {
        const running = b.processing_status !== 'ended'
        return {
          id: b.id,
          createdAt: Date.parse(b.created_at),
          running,
          finished: !running && !!b.results_url,
          // There is no failed status: a batch that ended without one success failed.
          failed: !running && !b.request_counts?.succeeded,
          endedAt: b.ended_at ? Date.parse(b.ended_at) : undefined,
          reason: null,
          raw: b,
        }
      })
    },
    async results(batch) {
      const res = await ok(await send(batch.raw.results_url, { headers }), 'Anthropic batch results')
      return parseRows(await res.text(), (line) => {
        const good = line.result?.type === 'succeeded'
        return {
          customId: line.custom_id,
          content: good ? (line.result.message?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('') : null,
          error: good ? null : describeError(line.result?.error?.error) ?? `request ${line.result?.type ?? 'failed'}`,
        }
      })
    },
  }
}

/**
 * One batch cycle. `pending` is the list of due opportunities, oldest first.
 * `applyResult(opportunityId, content, batchCreatedAt)` writes a summary only
 * if it is newer than the stored one. Returns counts for the log line.
 *
 * With nothing due, results are not downloaded: every stored summary is already
 * newer than its email. Otherwise the last three days are read again, because
 * the provider's list does not say which programs are in a batch.
 *
 * Throws after a batch failure other than exhausted credit, so the run fails.
 * @param {{
 *   client: BatchClient,
 *   model: string,
 *   pending: string[],
 *   buildRequest: (opportunityId: string) => Promise<Omit<BatchRequest, 'customId'> | null>,
 *   applyResult: (opportunityId: string, content: string, batchCreatedAt: number) => Promise<boolean>,
 *   maxRequests?: number,
 *   extraBody?: Record<string, any>,
 *   lookbackMs?: number,
 *   now?: number,
 * }} cycle
 * @returns {Promise<{ applied: number, failed: number, submitted: number, batchId: string | null, waitingOn: string[], waitingReason?: string }>}
 */
export async function runSummaryBatchCycle({ client, model, pending, buildRequest, applyResult, maxRequests = 500, extraBody, lookbackMs = 3 * 24 * 60 * 60 * 1000, now = Date.now() }) {
  const since = now - lookbackMs
  const batches = (await client.list(since)).filter((b) => b.running || b.createdAt > since)
  const waitingOn = batches.filter((b) => b.running).map((b) => b.id)
  let applied = 0
  let failed = 0
  if (!pending.length) return { applied, failed, submitted: 0, batchId: null, waitingOn }

  const newest = [...batches].sort((a, b) => b.createdAt - a.createdAt)[0]
  /** @type {string | null} */
  let failure = newest?.failed ? newest.reason ?? 'no reason given' : null
  for (const batch of batches.filter((b) => b.finished)) {
    const rows = await client.results(batch)
    for (const row of rows) {
      const opportunityId = row.customId === null ? null : opportunityIdOf(row.customId)
      if (row.customId !== null && !opportunityId) continue
      if (!opportunityId || !row.content) {
        failed += 1
        log('warn', 'summary_batch_row_failed', { batchId: batch.id, ...(opportunityId ? { opportunityId } : {}), ...errorFields(row.error ?? 'no content') })
        continue
      }
      if (await applyResult(opportunityId, row.content, batch.createdAt)) applied += 1
    }
    // A batch without one usable line failed, whatever its status says. Its
    // lines can also give a reason that the batch itself does not.
    if (batch === newest && (batch.failed || !rows.some((row) => row.content))) {
      const reasons = [batch.reason, ...rows.map((row) => row.error)].filter((reason) => !!reason)
      failure = reasons.find(isCreditExhausted) ?? reasons[0] ?? 'no content'
    }
  }
  if (waitingOn.length) return { applied, failed, submitted: 0, batchId: null, waitingOn }

  const waitForCredit = () => ({ applied, failed, submitted: 0, batchId: null, waitingOn, waitingReason: 'direct AI credit is used up' })
  const outOfCredit = isCreditExhausted(failure)
  const paused = failure !== null && now - (newest.endedAt ?? newest.createdAt) < RETRY_PAUSE_MS
  if (paused && outOfCredit) return waitForCredit()

  const requests = []
  for (const opportunityId of paused ? [] : pending) {
    if (requests.length >= maxRequests) break
    const request = await buildRequest(opportunityId)
    if (request) requests.push({ customId: customIdFor(opportunityId), ...request })
  }
  let batchId = null
  if (requests.length) {
    try {
      batchId = await client.submit(requests, model, extraBody)
    } catch (error) {
      if (isCreditExhausted(error?.message)) return waitForCredit()
      throw error
    }
  }
  if (failure !== null && !outOfCredit) {
    log('error', 'summary_batch_failed', { batchId: newest.id, ...errorFields(failure), applied, failed, submitted: requests.length, retryBatchId: batchId })
    throw new Error(`summary batch failed: ${failure}`)
  }
  return { applied, failed, submitted: requests.length, batchId, waitingOn }
}
