import { describe, expect, it } from 'vitest'
import { endpointChain, isCreditExhausted, routesFromRpc, targetFor } from './lib/ai-route.mjs'

describe('central AI route (#83)', () => {
  it('defaults OpenAI and Claude to direct, then Straitly', () => {
    expect(endpointChain('openai/gpt-6-luna')).toEqual(['openai-direct', 'straitly-direct'])
    expect(endpointChain('anthropic/claude-haiku-5-5')).toEqual(['anthropic-direct', 'straitly-direct'])
    expect(endpointChain('google/gemini-3-flash-preview')).toEqual(['openrouter'])
  })
  it('follows the central route and its fallback', () => {
    const routes = routesFromRpc([{ model_id: 'claude-haiku-5-5', provider_endpoint: 'straitly-direct', fallback_endpoint: null, scope: '*' }])
    expect(endpointChain('anthropic/claude-haiku-5-5', routes)).toEqual(['straitly-direct'])
    const routes2 = routesFromRpc([{ model_id: 'gpt-6-luna', provider_endpoint: 'openai-direct', fallback_endpoint: 'straitly-direct' }])
    expect(endpointChain('openai/gpt-6-luna', routes2)).toEqual(['openai-direct', 'straitly-direct'])
  })
  it('sends plain model ids to Straitly', () => {
    expect(targetFor('straitly-direct', 'openai/gpt-6-luna', { STRAITLY_API_KEY: 'k' })).toMatchObject({ url: 'https://api.straitly.ai/v1/chat/completions', model: 'gpt-6-luna', key: 'k' })
  })
  it('recognises credit exhaustion only', () => {
    expect(isCreditExhausted('{"error":{"code":"insufficient_quota"}}')).toBe(true)
    expect(isCreditExhausted('Your credit balance is too low to access the Anthropic API')).toBe(true)
    expect(isCreditExhausted('{"code":"billing_hard_limit_reached"}')).toBe(true)
    expect(isCreditExhausted('HTTP 500 server error')).toBe(false)
  })
})
