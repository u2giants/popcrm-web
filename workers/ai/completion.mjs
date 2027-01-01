import { endpointChain, isCreditExhausted, routesFromRpc, targetFor } from '../lib/ai-route.mjs'
import { must } from '../lib/database.mjs'
import { errorFields, log } from '../lib/log.mjs'
import { reportProviderFailure } from '../lib/provider-registry.mjs'
import { PROVIDER_RULES_UNAVAILABLE, upstreamFetch } from '../lib/worker-foundation.mjs'

/** @typedef {import('../runtime.mjs').WorkerRuntime} WorkerRuntime */

// CRM default: Luna-6 at medium reasoning (owner request 2026-11-24).
const DEFAULT_AI_MODEL = 'GPT_6_LUNA'
const MODEL_VALUE_MAP = {
  GPT_6_LUNA: 'openai/gpt-6-luna',
  GPT_5_4: 'openai/gpt-5.4', GPT_5_4_MINI: 'openai/gpt-5.4-mini', GPT_5_4_NANO: 'openai/gpt-5.4-nano',
  GEMINI_3_1_PRO: 'google/gemini-3.1-pro-preview', GEMINI_3_FLASH: 'google/gemini-3-flash-preview',
  GEMINI_3_1_FLASH_LITE: 'google/gemini-3.1-flash-lite-preview', GEMINI_3_1_FLASH_IMAGE: 'google/gemini-3.1-flash-image-preview',
  GEMINI_2_FLASH: 'google/gemini-2.0-flash-001', CLAUDE_SONNET_4_6: 'anthropic/claude-sonnet-4-6', CLAUDE_HAIKU_4_5: 'anthropic/claude-haiku-4-5',
}
function resolveModel(stored) { return MODEL_VALUE_MAP[stored] || stored }
/** @param {WorkerRuntime} ctx */
export async function routingModel(ctx, task = 'email_routing_model') {
  const sharedModel = ctx.ai.config ? await ctx.ai.config.getFeatureModel(task).catch(() => null) : null
  if (sharedModel) return resolveModel(sharedModel)
  const rows = must(await ctx.crm('ai_model_config').select(`id,${task}`).limit(1))
  return resolveModel(rows[0]?.[task] || DEFAULT_AI_MODEL)
}

// OpenAI and Anthropic models go to the direct API first and fall back to
// Straitly only when the direct account is out of credit (owner ruling
// 2026-12-11, #83). Central Admin sets the order per model via
// core.get_ai_model_routes('popcrm'); OPENAI_ROUTE=openrouter keeps the legacy
// OpenRouter path for unrouted OpenAI models. Every other model uses OpenRouter.
/** @param {WorkerRuntime} ctx */
export function chatCompletionTargets(ctx, model, env = ctx.env, routes = new Map()) {
  return endpointChain(model, routes, env).map((endpoint) => targetFor(endpoint, model, env))
}

/** @param {WorkerRuntime} ctx */
export function chatCompletionTarget(ctx, model, env = ctx.env, routes = new Map()) {
  return chatCompletionTargets(ctx, model, env, routes)[0]
}

const MODEL_ROUTES_TTL_MS = 10 * 60 * 1000

/** @param {WorkerRuntime} ctx */
export async function centralModelRoutes(ctx) {
  if (Date.now() - ctx.ai.modelRoutes.at < MODEL_ROUTES_TTL_MS) return ctx.ai.modelRoutes.routes
  try {
    const schemaApi = ctx.sb?.schema?.('core')
    if (typeof schemaApi?.rpc !== 'function') return ctx.ai.modelRoutes.routes
    const { data, error } = await schemaApi.rpc('get_ai_model_routes', { p_app_slug: 'popcrm' })
    if (error) throw new Error(error.message)
    ctx.ai.modelRoutes = { at: Date.now(), routes: routesFromRpc(data) }
  } catch (error) {
    log('warn', 'ai_routes_unavailable', { ...errorFields(error), kept: 'last routes' })
    ctx.ai.modelRoutes = { ...ctx.ai.modelRoutes, at: Date.now() - MODEL_ROUTES_TTL_MS + 60_000 }
  }
  return ctx.ai.modelRoutes.routes
}

/**
 * @param {WorkerRuntime} ctx
 * @param {Pick<ReturnType<typeof targetFor>, 'provider' | 'model'>} target
 * @param {any} body
 * @param {{ registry?: Pick<WorkerRuntime['ai']['providerRegistry'], 'applyToBody'>, config?: Pick<WorkerRuntime['ai']['config'], 'getProviderRules'>, taskScopes?: string[] }} [options]
 */
export async function applyProviderRegistryForTarget(ctx, target, body, {
  registry = ctx.ai.providerRegistry,
  config = ctx.ai.config,
  taskScopes = ['text'],
} = {}) {
  if (target?.provider !== 'OpenRouter') return body
  const rules = await config?.getProviderRules().catch(() => null)
  if (!registry || !Array.isArray(rules)) {
    throw Object.assign(new Error('OpenRouter provider rules are temporarily unavailable'), { status: 503, code: PROVIDER_RULES_UNAVAILABLE })
  }
  return registry.applyToBody(body, { model: target.model, taskScopes, rules })
}

/** @param {WorkerRuntime} ctx */
export async function chatCompletion(ctx, label, title, model, payload) {
  const sharedKey = (id) => (ctx.ai.config ? ctx.ai.config.getKey(id).catch(() => null) : null)
  const [openai, openrouter, anthropic, straitly, routes] = await Promise.all([
    sharedKey('openai'), sharedKey('openrouter'), sharedKey('anthropic'), sharedKey('straitly'), centralModelRoutes(ctx),
  ])
  const effectiveEnv = {
    ...ctx.env,
    ...(openai ? { OPENAI_API_KEY: openai } : {}),
    ...(openrouter ? { OPENROUTER_API_KEY: openrouter } : {}),
    ...(anthropic ? { ANTHROPIC_API_KEY: anthropic } : {}),
    ...(straitly ? { STRAITLY_API_KEY: straitly } : {}),
  }
  const targets = chatCompletionTargets(ctx, model, effectiveEnv, routes)
  for (let index = 0; index < targets.length; index += 1) {
    const target = targets[index]
    const next = targets[index + 1]
    if (!target.key && next?.key) {
      log('warn', 'ai-missing-key-fallback', { label, model: target.model, from: target.endpoint, to: next.endpoint })
      continue
    }
    try {
      return await chatCompletionOnce(ctx, label, title, target, payload)
    } catch (error) {
      if (!next || !isCreditExhausted(error.message)) throw error
      if (!next.key) throw new Error(`${error.message}; ${next.provider} fallback skipped: ${next.keyName} is not set`, { cause: error })
      log('warn', 'ai-credit-fallback', { label, model: target.model, from: target.endpoint, to: next.endpoint })
    }
  }
  throw new Error(`${label} skipped: no AI endpoint for ${model}`)
}

/**
 * @param {WorkerRuntime} ctx
 * @param {string} label
 * @param {string} title
 * @param {ReturnType<typeof targetFor>} target
 * @param {any} payload
 */
async function chatCompletionOnce(ctx, label, title, target, payload) {
  if (!target.key) throw new Error(`${target.provider} ${label} skipped: ${target.keyName} is not set`)
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${target.key}` }
  let body = { model: target.model, ...payload }
  const isGpt = target.model.includes('gpt-6') || target.model.includes('gpt-5')
  if (target.provider === 'OpenRouter') Object.assign(headers, { 'HTTP-Referer': ctx.supabaseUrl, 'X-Title': title })
  if (target.provider === 'OpenAI' || isGpt) delete body.temperature // GPT-5+ only accepts the default temperature
  if (isGpt) {
    const effort = String(ctx.env.OPENAI_REASONING_EFFORT || 'medium').trim().toLowerCase()
    if (target.provider === 'OpenRouter') body.reasoning = { effort }
    else body.reasoning_effort = effort
  }
  if (target.provider === 'OpenRouter') {
    body = await applyProviderRegistryForTarget(ctx, target, body)
    if (body.provider?.ignore?.length || body.provider?.order?.length) {
      log('info', 'openrouter-provider-routing', { model: target.model,
        ignore: body.provider.ignore ?? [], order: body.provider.order ?? [] })
    }
  }
  let res
  try {
    res = await upstreamFetch(ctx, `${target.provider} ${label}`, target.url, { method: 'POST', headers, body: JSON.stringify(body) }, { timeoutMs: ctx.settings.upstream.OPENROUTER_FETCH_TIMEOUT_MS })
  } catch (error) {
    if (target.provider === 'OpenRouter') {
      reportProviderFailure({ schemaApi: ctx.sb?.schema?.('core'), model: target.model, taskScope: 'text', kind: /timeout|abort/i.test(`${error?.name || ''} ${error?.message || ''}`) ? 'timeout' : 'other' })
    }
    throw error
  }
  if (!res.ok) {
    if (target.provider === 'OpenRouter') reportProviderFailure({ schemaApi: ctx.sb?.schema?.('core'), model: target.model, taskScope: 'text', status: res.status })
    const detail = await res.text().catch(() => '')
    const reason = isCreditExhausted(detail) ? ' (credit or quota exhausted: insufficient_quota)' : ''
    throw new Error(`${target.provider} ${label} failed: HTTP ${res.status}${reason}`)
  }
  const json = await res.json()
  log('info', 'ai-call', { label, endpoint: target.endpoint, model: target.model })
  return json.choices?.[0]?.message?.content
}
