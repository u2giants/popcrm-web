import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { anthropicBatchClient, customIdFor, openAiBatchClient, runSummaryBatchCycle } from './lib/summary-batch.mjs'

function fakeClient({ batches = [], results = {} } = {}) {
  const submitted = []
  return {
    submitted,
    provider: 'openai-direct',
    list: async () => batches,
    results: async (b) => results[b.id] ?? [],
    submit: async (requests, model) => { submitted.push({ requests, model }); return 'batch-new' },
  }
}
const build = async (id) => ({ messages: [{ role: 'user', content: id }] })

describe('summary batch cycle', () => {
  it('applies finished results with the batch submit time, then submits the due programs', async () => {
    const applied = []
    const client = fakeClient({
      batches: [{ id: 'b1', createdAt: 1000, finished: true, running: false }],
      results: { b1: [{ customId: customIdFor('opp-1'), content: '{"summary":"x"}' }, { customId: customIdFor('opp-2'), content: null, error: 'bad' }] },
    })
    const out = await runSummaryBatchCycle({ client, model: 'gpt-6-luna', pending: ['opp-3'], buildRequest: build, applyResult: async (...a) => { applied.push(a); return true }, now: 2000 })
    expect(applied).toEqual([['opp-1', '{"summary":"x"}', 1000]])
    expect(out).toMatchObject({ applied: 1, failed: 1, submitted: 1, batchId: 'batch-new' })
    expect(client.submitted[0].requests[0].customId).toBe('sum_opp-3')
  })
  it('submits nothing while one of our batches is still running', async () => {
    const client = fakeClient({ batches: [{ id: 'b2', createdAt: 1000, finished: false, running: true }] })
    const out = await runSummaryBatchCycle({ client, model: 'm', pending: ['opp-1'], buildRequest: build, applyResult: async () => true, now: 2000 })
    expect(out).toMatchObject({ submitted: 0, waitingOn: ['b2'] })
    expect(client.submitted).toHaveLength(0)
  })
  it('talks only to the direct provider APIs, never Straitly', async () => {
    const urls = []
    const fetchImpl = async (url) => { urls.push(String(url)); return new Response(JSON.stringify({ id: 'x', data: [] }), { status: 200 }) }
    await openAiBatchClient({ key: 'k', fetchImpl }).submit([{ customId: 'sum_a', messages: [] }], 'gpt-6-luna')
    await anthropicBatchClient({ key: 'k', fetchImpl }).submit([{ customId: 'sum_a', messages: [{ role: 'system', content: 's' }, { role: 'user', content: 'u' }] }], 'claude-haiku-5-5')
    expect(urls).toEqual(['https://api.openai.com/v1/files', 'https://api.openai.com/v1/batches', 'https://api.anthropic.com/v1/messages/batches'])
  })
})

const NOW = Date.parse('2026-12-31T12:00:00Z')
const minutesAgo = (minutes) => NOW - minutes * 60_000
const inSeconds = (minutes) => minutesAgo(minutes) / 1000
const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
const lines = (...rows) => new Response(rows.map((row) => (typeof row === 'string' ? row : JSON.stringify(row))).join('\n'))
const summaryLine = (id) => ({ custom_id: customIdFor(id), response: { status_code: 200, body: { choices: [{ message: { content: 'text' } }] } } })
const openAiBatch = (id, status, minutes, extra = {}) => ({ id, status, created_at: inSeconds(minutes + 5), metadata: { kind: 'popcrm-opportunity-summary' }, ...extra })
const onePage = (...data) => ({ '': { data, has_more: false } })

// The real OpenAI client over canned answers. `pages` maps a page marker ('' for the first page) to its answer.
function openAi({ pages, files = {}, create = () => json({ id: 'batch-new' }) }) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    const { pathname, searchParams } = new URL(url)
    calls.push(`${init.method ?? 'GET'} ${pathname}`)
    if (init.method === 'POST') return pathname === '/v1/files' ? json({ id: 'file-in' }) : create()
    if (pathname === '/v1/batches') return json(pages[searchParams.get('after') ?? ''])
    return files[pathname.split('/')[3]].clone()
  }
  return { client: openAiBatchClient({ key: 'k', fetchImpl }), calls, creates: () => calls.filter((call) => call === 'POST /v1/batches').length }
}
const cycle = (client, extra = {}) => runSummaryBatchCycle({ client, model: 'm', pending: ['opp-1'], buildRequest: build, applyResult: async () => true, now: NOW, ...extra })

describe('failed summary batches (#141)', () => {
  let logs = []
  beforeEach(() => {
    logs = []
    vi.spyOn(console, 'log').mockImplementation((line) => { logs.push(JSON.parse(line)) })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('reports a failed batch and does not resubmit at once', async () => {
    const batch = openAiBatch('b1', 'failed', 29, { failed_at: inSeconds(29), errors: { data: [{ code: 'model_not_found', message: 'no such model' }] } })
    const { client, creates } = openAi({ pages: onePage(batch) })
    await expect(cycle(client)).rejects.toThrow('summary batch failed: model_not_found: no such model')
    expect(creates()).toBe(0)
    expect(logs).toContainEqual(expect.objectContaining({ level: 'error', event: 'summary_batch_failed', batchId: 'b1', submitted: 0 }))
  })

  it('sends the work once more after 30 minutes, and still ends as failed', async () => {
    const batch = openAiBatch('b1', 'failed', 31, { failed_at: inSeconds(31), errors: { data: [{ code: 'server_error', message: 'x' }] } })
    const { client, creates } = openAi({ pages: onePage(batch) })
    await expect(cycle(client)).rejects.toThrow('server_error')
    expect(creates()).toBe(1)
    expect(logs).toContainEqual(expect.objectContaining({ event: 'summary_batch_failed', submitted: 1, retryBatchId: 'batch-new' }))
  })

  it('does not fail for an old failure once a later batch is running or has worked', async () => {
    const old = openAiBatch('b1', 'failed', 90, { failed_at: inSeconds(90) })
    const running = openAi({ pages: onePage(old, openAiBatch('b2', 'cancelling', 1)) })
    expect(await cycle(running.client)).toMatchObject({ submitted: 0, waitingOn: ['b2'] })
    const worked = openAi({ pages: onePage(old, openAiBatch('b2', 'completed', 10, { output_file_id: 'out' })), files: { out: lines(summaryLine('opp-9')) } })
    expect(await cycle(worked.client)).toMatchObject({ applied: 1, submitted: 1 })
  })

  it('treats an expired batch as failed', async () => {
    // Expiry comes a day after sending, so the pause counts from the expiry.
    const batch = openAiBatch('b1', 'expired', 24 * 60, { expired_at: inSeconds(5), output_file_id: 'out', error_file_id: 'err' })
    const { client, creates } = openAi({
      pages: onePage(batch),
      files: { out: lines(summaryLine('opp-1')), err: lines({ custom_id: 'sum_opp-2', response: null, error: { code: 'batch_expired', message: 'too late' } }) },
    })
    const applied = []
    await expect(cycle(client, { applyResult: async (id) => { applied.push(id); return true } })).rejects.toThrow('batch expired')
    expect(applied).toEqual(['opp-1'])
    expect(creates()).toBe(0)
    const cancelled = openAi({ pages: onePage(openAiBatch('b1', 'cancelled', 5, { cancelled_at: inSeconds(5) })) })
    await expect(cycle(cancelled.client)).rejects.toThrow('batch cancelled')
  })

  it('treats exhausted credit as waiting', async () => {
    const waiting = { submitted: 0, batchId: null, waitingReason: 'direct AI credit is used up' }
    // The batch, its error file, or the submission itself can say so.
    const batch = openAiBatch('b1', 'failed', 5, { failed_at: inSeconds(5), errors: { data: [{ code: 'insufficient_quota', message: 'x' }] } })
    expect(await cycle(openAi({ pages: onePage(batch) }).client)).toMatchObject(waiting)
    const everyLineFailed = openAiBatch('b1', 'completed', 5, { completed_at: inSeconds(5), error_file_id: 'err' })
    const errorLine = { custom_id: 'sum_opp-1', response: { status_code: 429, body: { error: { code: 'insufficient_quota', message: 'x' } } }, error: null }
    expect(await cycle(openAi({ pages: onePage(everyLineFailed), files: { err: lines(errorLine) } }).client)).toMatchObject({ ...waiting, failed: 1 })
    const refused = openAi({ pages: onePage(), create: () => json({ error: { code: 'insufficient_quota' } }, 429) })
    expect(await cycle(refused.client)).toMatchObject(waiting)
    const broken = openAi({ pages: onePage(), create: () => json({ error: { code: 'server_error' } }, 500) })
    await expect(cycle(broken.client)).rejects.toThrow('HTTP 500')
  })

  it('finds a running batch beyond the first page', async () => {
    const { client, calls } = openAi({ pages: {
      '': { data: [{ ...openAiBatch('other', 'completed', 10), metadata: {} }], has_more: true, last_id: 'other' },
      other: { data: [openAiBatch('b1', 'in_progress', 20)], has_more: true, last_id: 'b1' },
      b1: { data: [openAiBatch('old', 'completed', 5 * 24 * 60)], has_more: true, last_id: 'old' },
    } })
    expect(await cycle(client)).toMatchObject({ submitted: 0, waitingOn: ['b1'] })
    // Three list pages, then it stops: the third is older than three days.
    expect(calls).toEqual(['GET /v1/batches', 'GET /v1/batches', 'GET /v1/batches'])
  })

  it('one bad line does not lose the others', async () => {
    const batch = openAiBatch('b1', 'completed', 10, { output_file_id: 'out' })
    const { client } = openAi({ pages: onePage(batch), files: { out: lines(summaryLine('opp-1'), '{"custom_id": "sum_', summaryLine('opp-2')) } })
    expect(await cycle(client)).toMatchObject({ applied: 2, failed: 1 })
  })

  it('a batch request stops at its time limit', async () => {
    vi.useFakeTimers()
    const fetchImpl = (_url, init) => new Promise((_resolve, reject) => { init.signal.addEventListener('abort', () => reject(init.signal.reason)) })
    for (const client of [openAiBatchClient({ key: 'k', fetchImpl }), anthropicBatchClient({ key: 'k', fetchImpl })]) {
      const stopped = expect(client.list(0)).rejects.toThrow('summary batch request failed')
      await vi.advanceTimersByTimeAsync(60_000)
      await stopped
    }
  })

  it('does not download results again when nothing is due', async () => {
    const { client, calls } = openAi({ pages: onePage(openAiBatch('b1', 'completed', 10, { output_file_id: 'out' })) })
    expect(await cycle(client, { pending: [] })).toMatchObject({ applied: 0, submitted: 0 })
    expect(calls).toEqual(['GET /v1/batches'])
  })

  it('reads a failed Anthropic batch, and its next page', async () => {
    const batch = (id, minutes, succeeded) => ({
      id, processing_status: 'ended', created_at: new Date(minutesAgo(minutes)).toISOString(), ended_at: new Date(minutesAgo(minutes - 10)).toISOString(),
      results_url: 'https://api.anthropic.com/results', request_counts: { succeeded },
    })
    const pages = { '': { data: [batch('a1', 20, 0)], has_more: true, last_id: 'a1' }, a1: { data: [batch('a2', 60, 1)], has_more: false } }
    const run = (message) => cycle(anthropicBatchClient({
      key: 'k',
      fetchImpl: async (url) => (url.endsWith('/results')
        ? lines({ custom_id: 'sum_opp-1', result: { type: 'errored', error: { error: { type: 'invalid_request_error', message } } } })
        : json(pages[new URL(url).searchParams.get('after_id') ?? ''])),
    }))
    await expect(run('bad model')).rejects.toThrow('invalid_request_error: bad model')
    expect(await run('Your credit balance is too low')).toMatchObject({ submitted: 0, waitingReason: 'direct AI credit is used up' })
  })
})
