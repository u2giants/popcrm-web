import { describe, expect, it } from 'vitest'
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
