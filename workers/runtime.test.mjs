import { expect, it, vi } from 'vitest'
import { centralModelRoutes, chatCompletionTarget, routingModel } from './ai/completion.mjs'
import { createFakeSupabase } from './lib/fake-supabase.mjs'
import { customersOwningDomain } from './routing/match.mjs'
import { routeEmail } from './routing/route-email.mjs'
import { createRuntime } from './runtime.mjs'

const MODEL = 'openai/gpt-test'
const DOMAIN = 'customer.example'

function fakeClient(id, providerEndpoint) {
  const model = `openai/gpt-test-${id}`
  const rpc = vi.fn(async (name) => ({
    data: name === 'get_ai_model_routes'
      ? [{ model_id: 'gpt-test', provider_endpoint: providerEndpoint }]
      : { assignments: [{ feature_key: 'email_routing_model', primary_model: model }], provider_rules: [] },
    error: null,
  }))
  return {
    model, rpc,
    client: createFakeSupabase({
      tables: {
        'core.customer': [{ id, domain: DOMAIN, customer_status: 'ACTIVE_CUSTOMER' }],
        'crm.ignore_rule': [{ id, rule_type: 'SUBJECT', pattern: id }],
      },
      rpc,
    }),
  }
}

it('keeps runtimes isolated', async () => {
  const a = fakeClient('a', 'openai-direct')
  const b = fakeClient('b', 'openrouter')
  const envA = {
    OPENAI_ROUTE: 'direct', OPENAI_API_KEY: 'test-key-a', CRM_REROUTE_AI: 'true',
    SUPABASE_SECRET_KEY: 'test-supabase-a', FIREFLIES_FETCH_TIMEOUT_MS: '1000',
  }
  const envB = {
    OPENAI_ROUTE: 'openrouter', OPENROUTER_API_KEY: 'test-key-b', CRM_REROUTE_AI: 'false',
    SUPABASE_SECRET_KEY: 'test-supabase-b', FIREFLIES_FETCH_TIMEOUT_MS: '2000',
  }
  const overridesA = { supabaseClient: a.client, routingSharedDomains: ['shared-a.example'] }
  const overridesB = { supabaseClient: b.client, routingSharedDomains: ['shared-b.example'] }
  const ctxA = createRuntime(envA, overridesA)
  const ctxB = createRuntime(envB, overridesB)
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    expect(ctxA.sb).toBe(a.client)
    expect(ctxB.sb).toBe(b.client)
    expect(ctxA.env.CRM_REROUTE_AI).toBe('true')
    expect(ctxB.env.CRM_REROUTE_AI).toBe('false')
    expect(ctxA.supabaseKeys.serverKey).toBe('test-supabase-a')
    expect(ctxB.supabaseKeys.serverKey).toBe('test-supabase-b')
    expect(ctxA.settings.upstream.FIREFLIES_FETCH_TIMEOUT_MS).toBe(1000)
    expect(ctxB.settings.upstream.FIREFLIES_FETCH_TIMEOUT_MS).toBe(2000)
    expect(ctxA.sharedRoutingDomains).toEqual(overridesA.routingSharedDomains)
    expect(ctxB.sharedRoutingDomains).toEqual(overridesB.routingSharedDomains)
    expect(chatCompletionTarget(ctxA, MODEL)).toMatchObject({ provider: 'OpenAI', key: 'test-key-a' })
    expect(chatCompletionTarget(ctxB, MODEL)).toMatchObject({ provider: 'OpenRouter', key: 'test-key-b' })

    expect(await customersOwningDomain(ctxA, DOMAIN)).toMatchObject([{ id: 'a' }])
    const reads = a.client.calls.length
    expect(await customersOwningDomain(ctxA, DOMAIN)).toMatchObject([{ id: 'a' }])
    expect(a.client.calls).toHaveLength(reads)
    expect(ctxB.cache.reference.size).toBe(0)
    expect(await customersOwningDomain(ctxB, DOMAIN)).toMatchObject([{ id: 'b' }])

    expect(await routingModel(ctxA)).toBe(a.model)
    expect(await routingModel(ctxA)).toBe(a.model)
    expect(a.rpc).toHaveBeenCalledOnce()
    expect(b.rpc).not.toHaveBeenCalled()
    expect(await routingModel(ctxB)).toBe(b.model)
    expect((await centralModelRoutes(ctxA)).get('gpt-test').provider_endpoint).toBe('openai-direct')
    expect(ctxB.ai.modelRoutes.routes.size).toBe(0)
    expect((await centralModelRoutes(ctxB)).get('gpt-test').provider_endpoint).toBe('openrouter')

    const message = { subject: 'Meeting', bodyText: '', addresses: ['test@unmatched.example'], task: 'fireflies_routing_model' }
    await routeEmail(ctxA, message)
    const routingReads = a.client.calls.length
    await routeEmail(ctxA, message)
    expect(a.client.calls).toHaveLength(routingReads)
    expect(ctxA.cache.reference.get('ignore_rules').value).toMatchObject([{ id: 'a' }])
    expect(ctxB.cache.reference.has('ignore_rules')).toBe(false)
    expect(ctxA.ai.scaledownKeyMissingLogged).toBe(true)
    expect(ctxB.ai.scaledownKeyMissingLogged).toBe(false)
    await routeEmail(ctxB, message)
    expect(ctxB.ai.scaledownKeyMissingLogged).toBe(true)
    expect(ctxB.cache.reference.get('ignore_rules').value).toMatchObject([{ id: 'b' }])
    expect(log.mock.calls.filter(([line]) => JSON.parse(line).event === 'email_ai_routing_disabled')).toHaveLength(2)
  } finally {
    log.mockRestore()
    clearInterval(ctxA.ai.refreshTimer)
    clearInterval(ctxB.ai.refreshTimer)
  }
})
