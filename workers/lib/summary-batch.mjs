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
 */

import { errorFields, log } from './log.mjs'

const OPENAI = 'https://api.openai.com/v1'
const ANTHROPIC = 'https://api.anthropic.com/v1'
export const SUMMARY_BATCH_KIND = 'popcrm-opportunity-summary'
const CUSTOM_PREFIX = 'sum_'

export const customIdFor = (opportunityId) => `${CUSTOM_PREFIX}${opportunityId}`
export const opportunityIdOf = (customId) => (String(customId).startsWith(CUSTOM_PREFIX) ? String(customId).slice(CUSTOM_PREFIX.length) : null)

async function ok(res, what) {
  if (res.ok) return res
  const detail = (await res.text().catch(() => '')).slice(0, 300)
  throw new Error(`${what} failed: HTTP ${res.status} ${detail}`)
}

function parseJsonl(text) {
  return String(text).split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line))
}

/**
 * @typedef {{ customId: string, messages: { role: string, content: string }[], responseFormat?: any }} BatchRequest
 * @typedef {{ id: string, createdAt: number, running: boolean, finished: boolean, raw: any }} Batch
 * @typedef {{ customId: string, content: string | null, error: string | null }} BatchRow
 * @typedef {object} BatchClient
 * @property {string} provider
 * @property {(requests: BatchRequest[], model: string, extraBody?: Record<string, any>) => Promise<string>} submit
 * @property {() => Promise<Batch[]>} list
 * @property {(batch: Batch) => Promise<BatchRow[]>} results
 */

/**
 * OpenAI Batch API on /v1/chat/completions.
 * @returns {BatchClient}
 */
export function openAiBatchClient({ key, fetchImpl = globalThis.fetch }) {
  const auth = { Authorization: `Bearer ${key}` }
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
      const file = await (await ok(await fetchImpl(`${OPENAI}/files`, { method: 'POST', headers: auth, body: form }), 'OpenAI batch file upload')).json()
      const batch = await (await ok(await fetchImpl(`${OPENAI}/batches`, {
        method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ input_file_id: file.id, endpoint: '/v1/chat/completions', completion_window: '24h', metadata: { kind: SUMMARY_BATCH_KIND } }),
      }), 'OpenAI batch create')).json()
      return batch.id
    },
    async list() {
      const body = await (await ok(await fetchImpl(`${OPENAI}/batches?limit=100`, { headers: auth }), 'OpenAI batch list')).json()
      return (body.data ?? []).filter((b) => b.metadata?.kind === SUMMARY_BATCH_KIND).map((b) => ({
        id: b.id,
        createdAt: b.created_at * 1000,
        running: ['validating', 'in_progress', 'finalizing'].includes(b.status),
        finished: b.status === 'completed' && !!b.output_file_id,
        raw: b,
      }))
    },
    async results(batch) {
      const res = await ok(await fetchImpl(`${OPENAI}/files/${batch.raw.output_file_id}/content`, { headers: auth }), 'OpenAI batch results')
      return parseJsonl(await res.text()).map((line) => ({
        customId: line.custom_id,
        content: line.response?.status_code === 200 ? line.response.body?.choices?.[0]?.message?.content ?? null : null,
        error: line.error?.message || (line.response?.status_code !== 200 ? `HTTP ${line.response?.status_code}` : null),
      }))
    },
  }
}

/**
 * Anthropic Message Batches API. The CRM key is CRM-only, so every batch on it is ours.
 * @returns {BatchClient}
 */
export function anthropicBatchClient({ key, fetchImpl = globalThis.fetch }) {
  const headers = { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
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
      const batch = await (await ok(await fetchImpl(`${ANTHROPIC}/messages/batches`, {
        method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }), 'Anthropic batch create')).json()
      return batch.id
    },
    async list() {
      const body = await (await ok(await fetchImpl(`${ANTHROPIC}/messages/batches?limit=100`, { headers }), 'Anthropic batch list')).json()
      return (body.data ?? []).map((b) => ({
        id: b.id,
        createdAt: Date.parse(b.created_at),
        running: b.processing_status !== 'ended',
        finished: b.processing_status === 'ended' && !!b.results_url,
        raw: b,
      }))
    },
    async results(batch) {
      const res = await ok(await fetchImpl(batch.raw.results_url, { headers }), 'Anthropic batch results')
      return parseJsonl(await res.text()).map((line) => ({
        customId: line.custom_id,
        content: line.result?.type === 'succeeded' ? (line.result.message?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('') : null,
        error: line.result?.type === 'succeeded' ? null : (line.result?.error?.error?.message || line.result?.type || 'unknown'),
      }))
    },
  }
}

/**
 * One batch cycle. `pending` is the list of due opportunities, oldest first.
 * `applyResult(opportunityId, content, batchCreatedAt)` writes a summary only
 * if it is newer than the stored one. Returns counts for the log line.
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
 * @returns {Promise<{ applied: number, failed: number, submitted: number, batchId: string | null, waitingOn: string[] }>}
 */
export async function runSummaryBatchCycle({ client, model, pending, buildRequest, applyResult, maxRequests = 500, extraBody, lookbackMs = 3 * 24 * 60 * 60 * 1000, now = Date.now() }) {
  const batches = await client.list()
  let applied = 0
  let failed = 0
  for (const batch of batches.filter((b) => b.finished && now - b.createdAt < lookbackMs)) {
    for (const row of await client.results(batch)) {
      const opportunityId = opportunityIdOf(row.customId)
      if (!opportunityId) continue
      if (!row.content) { failed += 1; log('warn', 'summary_batch_row_failed', { batchId: batch.id, opportunityId, ...errorFields(row.error) }); continue }
      if (await applyResult(opportunityId, row.content, batch.createdAt)) applied += 1
    }
  }
  const running = batches.filter((b) => b.running)
  if (running.length) return { applied, failed, submitted: 0, batchId: null, waitingOn: running.map((b) => b.id) }
  const requests = []
  for (const opportunityId of pending) {
    if (requests.length >= maxRequests) break
    const request = await buildRequest(opportunityId)
    if (request) requests.push({ customId: customIdFor(opportunityId), ...request })
  }
  if (!requests.length) return { applied, failed, submitted: 0, batchId: null, waitingOn: [] }
  const batchId = await client.submit(requests, model, extraBody)
  return { applied, failed, submitted: requests.length, batchId, waitingOn: [] }
}
