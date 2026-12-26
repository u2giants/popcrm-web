import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import {
  createProviderRegistry,
  reportProviderFailure,
  resolveProviderDirective,
  safeProviderFailureDetail,
} from './lib/provider-registry.mjs'

// The published fixtures themselves (synced from popcre/shared-db), never a private copy.
const vectors = JSON.parse(readFileSync(new URL('../shared-db/docs/ai-provider-registry-test-vectors.json', import.meta.url), 'utf8'))

describe('POP CRM provider registry directives', () => {
  it.each(vectors.cases.map((testCase) => [testCase.name, testCase]))('%s matches the shared contract', (_name, testCase) => {
    const actual = resolveProviderDirective({
      model: testCase.model,
      taskScopes: testCase.task_scopes,
      rules: testCase.rules,
      endpointTags: testCase.endpoint_tags,
      callerProvider: testCase.caller_provider,
      now: Date.parse(vectors.now),
    })
    expect(actual.provider?.ignore || []).toEqual(testCase.expect.ignore)
    expect(actual.provider?.order || []).toEqual(testCase.expect.order)
    expect(actual.provider?.allow_fallbacks ?? null).toBe(testCase.expect.allow_fallbacks)
    expect(actual.provider?.sort ?? null).toBe(testCase.expect.sort)
    expect(actual.tips).toEqual(testCase.expect.tips)
  })

  it('sends the validated order only while the price check is at most 8 hours old', async () => {
    const model = 'z-ai/glm-5.3-flash'
    const checkedAt = Date.parse('2026-12-04T18:00:00Z')
    const rules = [{ model_id: model, provider_slug: 'wafer/us', status: 'validated', task_scope: 'text', request_tips: {},
      price_prompt: 1e-7, price_completion: 4e-7, price_checked_at: new Date(checkedAt).toISOString() }]
    const send = (now) => createProviderRegistry({ fetchImpl: vi.fn(), now: () => now }).applyToBody({ model }, { model, rules })
    const eightHours = 8 * 60 * 60 * 1000
    expect((await send(checkedAt + eightHours)).provider).toEqual({ order: ['wafer/us'], allow_fallbacks: true })
    expect((await send(checkedAt + eightHours + 1)).provider).toEqual({ sort: 'price' })
  })

  it('caps output only for a valid positive token limit', async () => {
    const registry = createProviderRegistry({ fetchImpl: vi.fn() })
    const rule = { model_id: 'z-ai/glm-5.3-flash', provider_slug: 'wafer/us', status: 'allow', task_scope: '*', request_tips: { max_tokens_cap: 300 } }
    const body = await registry.applyToBody({ model: 'z-ai/glm-5.3-flash', max_tokens: 800 }, { model: 'z-ai/glm-5.3-flash', rules: [rule] })
    expect(body.max_tokens).toBe(300)

    rule.request_tips.max_tokens_cap = 1_000_001
    const unchanged = await registry.applyToBody({ model: 'z-ai/glm-5.3-flash', max_tokens: 800 }, { model: 'z-ai/glm-5.3-flash', rules: [rule] })
    expect(unchanged.max_tokens).toBe(800)
  })

  it('expands endpoint families and caches successful endpoint reads', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: { endpoints: [
      { provider_name: 'Sail Research', tag: 'sail-research/fp4' },
      { provider_name: 'Sail Research', tag: 'sail-research/fp8' },
    ] } }), { status: 200 }))
    const registry = createProviderRegistry({ fetchImpl })
    const first = await registry.getEndpointTags('z-ai/glm-5.3-flash')
    const second = await registry.getEndpointTags('z-ai/glm-5.3-flash')
    expect(first).toEqual(['sail-research/fp4', 'sail-research/fp8'])
    expect(second).toEqual(first)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl.mock.calls[0][0]).toBe('https://openrouter.ai/api/v1/models/z-ai/glm-5.3-flash/endpoints')
  })

  it('keeps the family block when endpoint discovery fails', async () => {
    const registry = createProviderRegistry({ fetchImpl: vi.fn(async () => new Response('unavailable', { status: 503 })) })
    const body = await registry.applyToBody({ model: 'z-ai/glm-5.3-flash' }, {
      model: 'z-ai/glm-5.3-flash',
      rules: [{ model_id: 'z-ai/glm-5.3-flash', provider_slug: 'sail-research/*', status: 'block', task_scope: '*', request_tips: {} }],
    })
    expect(body.provider.ignore).toEqual(['sail-research'])
  })

  it('embeds an image only from configured storage and preserves the caller input', async () => {
    const model = 'fixture/model'
    const rules = [{ model_id: model, provider_slug: 'wafer/us', status: 'allow',
      task_scope: '*', request_tips: { image_as_base64: true } }]
    const fetchImpl = vi.fn(async () => new Response('fixture', {
      headers: { 'content-type': 'image/png' },
    }))
    const registry = createProviderRegistry({ fetchImpl, imageOrigin: 'https://fixture.test' })
    const input = (url) => ({ model, messages: [{ content: [{ type: 'image_url', image_url: { url } }] }] })
    const url = 'https://fixture.test/storage/v1/object/sign/fixture.png'
    const original = input(url)
    await expect(registry.applyToBody(input('https://external.test/image.png'), { model, rules })).rejects.toThrow('outside configured storage')
    expect(fetchImpl).not.toHaveBeenCalled()
    const body = await registry.applyToBody(original, { model, rules })
    expect(body.messages[0].content[0].image_url.url).toBe('data:image/png;base64,Zml4dHVyZQ==')
    expect(original.messages[0].content[0].image_url.url).toBe(url)
    expect(fetchImpl.mock.calls[0][1].redirect).toBe('error')
  })

  it('reports only a sanitized, nonblocking failure detail', async () => {
    expect(safeProviderFailureDetail({ status: 502 })).toBe('OpenRouter http_error 502')
    const rpc = vi.fn(() => Promise.reject(new Error('contains private response text')))
    expect(() => reportProviderFailure({ schemaApi: { rpc }, model: 'z-ai/glm-5.3-flash', status: 502 })).not.toThrow()
    expect(rpc).toHaveBeenCalledWith('report_ai_provider_observation', expect.objectContaining({
      p_reporting_app: 'popcrm',
      p_outcome: 'http_error',
      p_provider_slug: 'unknown',
      p_detail: 'OpenRouter http_error 502',
    }))
    expect(() => reportProviderFailure({ schemaApi: { rpc: () => { throw new Error('offline') } }, model: 'm/x' })).not.toThrow()
  })
})
