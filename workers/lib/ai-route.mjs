/**
 * Central AI model routing (owner ruling 2026-12-11, u2giants/popcrm-web#83).
 *
 * OpenAI and Anthropic models go to the direct API first; when that fails
 * because the account is out of credit or quota, the same request is retried
 * on the fallback endpoint (Straitly). The order comes from Central Admin via
 * `core.get_ai_model_routes('popcrm')` (`provider_endpoint` + `fallback_endpoint`,
 * popcre/shared-db#7649). A model with no central route uses direct, then Straitly.
 */

/** @type {Record<string, { provider: string, url: string, keyName: string }>} */
export const ENDPOINTS = {
  'openai-direct': { provider: 'OpenAI', url: 'https://api.openai.com/v1/chat/completions', keyName: 'OPENAI_API_KEY' },
  'anthropic-direct': { provider: 'Anthropic', url: 'https://api.anthropic.com/v1/chat/completions', keyName: 'ANTHROPIC_API_KEY' },
  'straitly-direct': { provider: 'Straitly', url: 'https://api.straitly.ai/v1/chat/completions', keyName: 'STRAITLY_API_KEY' },
  openrouter: { provider: 'OpenRouter', url: 'https://openrouter.ai/api/v1/chat/completions', keyName: 'OPENROUTER_API_KEY' },
}

const PREFIXES = ['openai-direct/', 'openai-api/', 'anthropic-direct/', 'straitly-direct/', 'openrouter/', 'openai/', 'anthropic/']

/** `gpt-6-luna` from `openai/gpt-6-luna`, `claude-haiku-5-5` from `anthropic/claude-haiku-5-5`. */
export function bareModelId(model) {
  let id = String(model ?? '').trim()
  for (const prefix of PREFIXES) if (id.toLowerCase().startsWith(prefix)) { id = id.slice(prefix.length); break }
  return id.toLowerCase()
}

function defaultDirect(model) {
  const raw = String(model ?? '').trim().toLowerCase()
  const bare = bareModelId(raw)
  if (raw.startsWith('openai/') || raw.startsWith('openai-direct/') || /^(gpt-|o\d)/.test(bare)) return 'openai-direct'
  if (raw.startsWith('anthropic/') || raw.startsWith('anthropic-direct/') || bare.startsWith('claude-')) return 'anthropic-direct'
  return null
}

/**
 * Map of bare model id -> { provider_endpoint, fallback_endpoint } from the RPC rows.
 * @returns {Map<string, { model_id: string, provider_endpoint: string, fallback_endpoint?: string | null }>}
 */
export function routesFromRpc(rows) {
  const map = new Map()
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row?.model_id && row?.provider_endpoint) map.set(String(row.model_id).trim().toLowerCase(), row)
  }
  return map
}

/**
 * Ordered endpoint names to try for `model`.
 * @param {string} model
 * @param {ReturnType<typeof routesFromRpc>} [routes]
 * @param {Record<string, string | undefined>} [env]
 * @returns {string[]}
 */
export function endpointChain(model, routes = new Map(), env = {}) {
  const route = routes.get(bareModelId(model))
  if (route) {
    const chain = [route.provider_endpoint]
    if (route.fallback_endpoint && route.fallback_endpoint !== route.provider_endpoint) chain.push(route.fallback_endpoint)
    return chain.filter((name) => ENDPOINTS[name])
  }
  const direct = defaultDirect(model)
  const legacyOpenRouter = String(env.OPENAI_ROUTE || '').trim().toLowerCase() === 'openrouter'
  if (!direct || (direct === 'openai-direct' && legacyOpenRouter)) return ['openrouter']
  return [direct, 'straitly-direct']
}

/**
 * Concrete target for one endpoint: provider label, URL, key, and the model id that endpoint expects.
 * @returns {{ endpoint: string, provider: string, url: string, key: string | undefined, keyName: string, model: string }}
 */
export function targetFor(endpoint, model, env = {}) {
  const spec = ENDPOINTS[endpoint]
  const key = env[spec.keyName]
  return {
    endpoint,
    provider: spec.provider,
    url: spec.url,
    key,
    keyName: spec.keyName,
    model: endpoint === 'openrouter' ? String(model) : bareModelId(model),
  }
}

const CREDIT_EXHAUSTED_MARKERS = [
  'insufficient_quota',
  'no credits remaining',
  'credit balance is too low',
  'exceeded your current quota',
  'billing_hard_limit_reached',
  'billing hard limit has been reached',
]

/** True when a direct OpenAI/Anthropic error says the account is out of credit. */
export function isCreditExhausted(message) {
  const text = String(message ?? '').toLowerCase()
  return CREDIT_EXHAUSTED_MARKERS.some((marker) => text.includes(marker))
}
