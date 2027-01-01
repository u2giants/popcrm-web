import { describe, it, expect, vi } from 'vitest'
import { applyProviderRegistryForTarget, chatCompletionTarget } from './ai/completion.mjs'
import { createFakeSupabase } from './lib/fake-supabase.mjs'
import { createRuntime } from './runtime.mjs'

const env = { OPENAI_API_KEY: 'test-openai', OPENROUTER_API_KEY: 'test-openrouter' }

describe('chatCompletionTarget', () => {
  it('sends OpenAI models directly to OpenAI by default', () => {
    const ctx = createRuntime(env, { supabaseClient: createFakeSupabase() })
    expect(chatCompletionTarget(ctx, 'openai/gpt-5.4-mini')).toMatchObject({ provider: 'OpenAI', url: 'https://api.openai.com/v1/chat/completions', key: 'test-openai', model: 'gpt-5.4-mini' })
  })
  it('switches OpenAI models back to OpenRouter with OPENAI_ROUTE=openrouter', () => {
    const ctx = createRuntime({ ...env, OPENAI_ROUTE: 'OpenRouter' }, { supabaseClient: createFakeSupabase() })
    expect(chatCompletionTarget(ctx, 'openai/gpt-5.4')).toMatchObject({ provider: 'OpenRouter', key: 'test-openrouter', model: 'openai/gpt-5.4' })
  })
  it('keeps non-OpenAI models on OpenRouter', () => {
    const ctx = createRuntime(env, { supabaseClient: createFakeSupabase() })
    expect(chatCompletionTarget(ctx, 'google/gemini-3-flash-preview')).toMatchObject({ provider: 'OpenRouter', model: 'google/gemini-3-flash-preview' })
  })

  it('leaves an OpenAI-direct request body untouched by the provider registry', async () => {
    const ctx = createRuntime(env, { supabaseClient: createFakeSupabase() })
    const body = { model: 'gpt-5.4-mini', messages: [{ role: 'user', content: 'hello' }], temperature: 0.2 }
    const applyToBody = vi.fn(async () => ({ changed: true }))
    const result = await applyProviderRegistryForTarget(ctx, chatCompletionTarget(ctx, 'openai/gpt-5.4-mini'), body, {
      registry: { applyToBody },
      config: { getProviderRules: vi.fn() },
    })
    expect(result).toBe(body)
    expect(applyToBody).not.toHaveBeenCalled()
  })

  it('defers OpenRouter requests before any valid rules arrive', async () => {
    const ctx = createRuntime(env, { supabaseClient: createFakeSupabase() })
    const body = { model: 'google/gemini-3-flash-preview', messages: [] }
    const applyToBody = vi.fn()
    await expect(applyProviderRegistryForTarget(ctx, chatCompletionTarget(ctx, body.model), body, {
      registry: { applyToBody },
      config: { getProviderRules: async () => null },
    })).rejects.toMatchObject({ status: 503, message: 'OpenRouter provider rules are temporarily unavailable' })
    expect(applyToBody).not.toHaveBeenCalled()
  })

  it('applies the cached rules to OpenRouter request bodies', async () => {
    const ctx = createRuntime(env, { supabaseClient: createFakeSupabase() })
    const body = { model: 'google/gemini-3-flash-preview', messages: [] }
    const rules = [{ model_id: body.model, provider_slug: 'wafer/us', status: 'prefer', task_scope: '*' }]
    const getProviderRules = vi.fn(async () => rules)
    const applyToBody = vi.fn(async (request, options) => ({ ...request, provider: { order: ['wafer/us'] }, options }))
    const result = await applyProviderRegistryForTarget(ctx, chatCompletionTarget(ctx, body.model), body, {
      registry: { applyToBody },
      config: { getProviderRules },
    })
    expect(getProviderRules).toHaveBeenCalledOnce()
    expect(applyToBody).toHaveBeenCalledWith(body, { model: body.model, taskScopes: ['text'], rules })
    expect(result.provider).toEqual({ order: ['wafer/us'] })
  })
})
