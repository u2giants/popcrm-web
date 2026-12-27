// Contract: popcre/shared-db docs/ai-provider-registry.md. 'prefer' is the legacy name of 'validated'.
const VALID_STATUSES = new Set(['allow', 'block', 'validated', 'prefer'])
const PRICE_SNAPSHOT_MAX_AGE_MS = 8 * 60 * 60 * 1000
const VALID_SLUG = /^[a-z0-9._-]+(?:\/(?:[a-z0-9._-]+|\*))?$/
const ENDPOINT_TTL_MS = 10 * 60 * 1000
const ENDPOINT_FAILURE_TTL_MS = 30 * 1000
const ENDPOINT_TIMEOUT_MS = 5 * 1000
const MAX_IMAGE_BYTES = 8 * 1024 * 1024

function validSlug(value) {
  return typeof value === 'string' && VALID_SLUG.test(value)
    && !value.split('/').some((segment) => /^\.+$/.test(segment))
}

function modelKey(value) {
  return String(value ?? '').trim().replace(/^openrouter:/i, '').split(':', 1)[0].toLowerCase()
}

function matchingRules(model, taskScopes, rules) {
  const key = modelKey(model)
  const scopes = Array.isArray(taskScopes) ? taskScopes : []
  return (Array.isArray(rules) ? rules : []).filter((rule) => modelKey(rule?.model_id) === key
    && VALID_STATUSES.has(rule?.status)
    && validSlug(rule.provider_slug)
    && (rule.task_scope === '*' || scopes.includes(rule.task_scope)))
}

function expand(rule, endpointTags) {
  if (!rule.provider_slug.endsWith('/*')) return [rule.provider_slug]
  const family = rule.provider_slug.slice(0, -2)
  const matching = endpointTags.filter((tag) => tag.startsWith(`${family}/`))
  return matching.length === 0 && rule.status === 'block' ? [family] : matching
}

function mergeTips(target, source) {
  if (source?.image_as_base64 === true) target.image_as_base64 = true
  if (source?.no_strict_schema === true) target.no_strict_schema = true
  const cap = source?.max_tokens_cap
  if (Number.isInteger(cap) && cap > 0 && cap <= 1_000_000) {
    target.max_tokens_cap = Math.min(target.max_tokens_cap ?? cap, cap)
  }
}

function hasFreshPrices(model, rules, now) {
  const key = modelKey(model)
  const times = (Array.isArray(rules) ? rules : [])
    .filter((rule) => modelKey(rule?.model_id) === key)
    .map((rule) => Date.parse(rule.price_checked_at))
    .filter(Number.isFinite)
  return times.length > 0 && now - Math.max(...times) <= PRICE_SNAPSHOT_MAX_AGE_MS
}

function rulePrice(rule) {
  const parts = [rule.price_prompt, rule.price_completion].map((value) => Number.parseFloat(value))
  return parts.every((value) => Number.isFinite(value) && value >= 0) ? parts[0] + parts[1] : Infinity
}

export function resolveProviderDirective({ model, taskScopes, rules, endpointTags = [], callerProvider = null, now = Date.now() }) {
  const tags = endpointTags.filter(validSlug)
  const matched = matchingRules(model, taskScopes, rules).map((rule) => ({ rule, tags: expand(rule, tags) }))
  const ignore = new Set((Array.isArray(callerProvider?.ignore) ? callerProvider.ignore : []).filter(validSlug))
  for (const { rule, tags: ruleTags } of matched) {
    if (rule.status === 'block') for (const tag of ruleTags) ignore.add(tag)
  }

  const blocked = (tag) => ignore.has(tag) || ignore.has(tag.split('/')[0])
  const validated = new Map()
  const tips = {}
  for (const { rule, tags: ruleTags } of matched) {
    if (rule.status === 'block') continue
    const eligible = ruleTags.filter((tag) => !blocked(tag))
    if (!eligible.length) continue
    if (rule.status !== 'allow') {
      for (const tag of eligible) validated.set(tag, Math.min(validated.get(tag) ?? Infinity, rulePrice(rule)))
    }
    mergeTips(tips, rule.request_tips)
  }

  const provider = { ...(callerProvider || {}) }
  if (ignore.size) provider.ignore = [...ignore]
  const pinned = callerProvider?.only?.length
    || (callerProvider?.allow_fallbacks === false && callerProvider.order?.length)
  if (!pinned && validated.size && hasFreshPrices(model, rules, now)) {
    const cheapestFirst = [...validated].sort(([tagA, a], [tagB, b]) => (a === b ? (tagA < tagB ? -1 : 1) : a - b))
    provider.order = [...new Set([...cheapestFirst.map(([tag]) => tag), ...(callerProvider?.order || [])])]
    provider.allow_fallbacks ??= true
    delete provider.sort
  } else if (!pinned && !provider.order?.length) {
    provider.sort ??= 'price'
  }
  return /** @type {{ provider: Record<string, any> | null, tips: { image_as_base64?: boolean, no_strict_schema?: boolean, max_tokens_cap?: number } }} */ ({ provider: Object.keys(provider).length ? provider : null, tips })
}

function timeoutSignal(timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  return { signal: controller.signal, clear: () => clearTimeout(timer) }
}

/**
 * @returns {{
 *   getEndpointTags: (model: string) => Promise<string[]>,
 *   applyToBody: (body: any, options?: { model?: string, taskScopes?: string[], rules?: any[], callerProvider?: any }) => Promise<any>,
 * }}
 */
export function createProviderRegistry({ fetchImpl = globalThis.fetch, now = Date.now, imageOrigin = null } = {}) {
  const endpointCache = new Map()

  /** @returns {Promise<string[]>} */
  async function getEndpointTags(model) {
    const key = modelKey(model)
    const cached = endpointCache.get(key)
    if (cached && cached.expiresAt > now()) return cached.tags
    if (cached?.pending) return cached.pending
    const segments = key.split('/')
    if (segments.length !== 2 || segments.some((part) => !part || /^\.+$/.test(part))) return []
    const timeout = timeoutSignal(ENDPOINT_TIMEOUT_MS)
    const pending = Promise.resolve().then(async () => {
      const path = segments.map(encodeURIComponent).join('/')
      const response = await fetchImpl(`https://openrouter.ai/api/v1/models/${path}/endpoints`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: timeout.signal,
        redirect: 'error',
      })
      if (!response.ok) throw new Error('endpoint lookup failed')
      const json = /** @type {any} */ (await response.json())
      if (!Array.isArray(json?.data?.endpoints)) throw new Error('Invalid endpoint catalog')
      const tags = [...new Set(json.data.endpoints.map((endpoint) => (
        typeof endpoint?.tag === 'string' ? endpoint.tag.trim().toLowerCase() : ''
      )).filter(validSlug))]
      endpointCache.set(key, { tags, expiresAt: now() + ENDPOINT_TTL_MS })
      return tags
    }).catch(() => {
      const tags = cached?.tags ?? []
      endpointCache.set(key, { tags, expiresAt: now() + ENDPOINT_FAILURE_TTL_MS })
      return tags
    }).finally(timeout.clear)
    endpointCache.set(key, { ...cached, pending })
    return pending
  }

  /**
   * @param {any} body
   * @param {{ model?: string, taskScopes?: string[], rules?: any[], callerProvider?: any }} [options]
   */
  async function applyToBody(body, { model, taskScopes = ['text'], rules = [], callerProvider = body?.provider } = {}) {
    const applicable = matchingRules(model, taskScopes, rules)
    const needsEndpoints = applicable.some((rule) => rule.provider_slug.endsWith('/*'))
    const endpointTags = needsEndpoints ? await getEndpointTags(model) : []
    const directive = resolveProviderDirective({ model, taskScopes, rules, endpointTags, callerProvider, now: now() })
    const next = { ...body }
    if (directive.provider) next.provider = directive.provider
    if (Number.isInteger(directive.tips.max_tokens_cap) && directive.tips.max_tokens_cap > 0) {
      if (Number.isInteger(next.max_tokens) && next.max_tokens > directive.tips.max_tokens_cap) {
        next.max_tokens = directive.tips.max_tokens_cap
      }
      if (Number.isInteger(next.max_output_tokens) && next.max_output_tokens > directive.tips.max_tokens_cap) {
        next.max_output_tokens = directive.tips.max_tokens_cap
      }
    }
    if (directive.tips.no_strict_schema && next.response_format?.type === 'json_schema') {
      next.response_format = { type: 'json_object' }
    }
    if (directive.tips.image_as_base64 && Array.isArray(next.messages)) {
      next.messages = await convertImageUrls(next.messages, fetchImpl, imageOrigin)
    }
    return next
  }

  return { getEndpointTags, applyToBody }
}

async function readImageBytes(response) {
  const reader = response.body?.getReader()
  if (!reader) throw new Error('OpenRouter image body is unavailable')
  const chunks = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > MAX_IMAGE_BYTES) {
        await reader.cancel()
        throw new Error('OpenRouter image is too large')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  if (!size) throw new Error('OpenRouter image is empty')
  return Buffer.concat(chunks, size)
}

async function convertImageUrls(messages, fetchImpl, imageOrigin) {
  return Promise.all(messages.map(async (message) => {
    if (!Array.isArray(message?.content)) return message
    const content = await Promise.all(message.content.map(async (part) => {
      const image = part?.type === 'image_url' ? part.image_url : null
      const source = typeof image === 'string' ? image : image?.url
      if (typeof source !== 'string' || source.startsWith('data:')) return part
      let url
      try {
        url = new URL(source)
      } catch {
        throw new Error('OpenRouter image URL is invalid')
      }
      if (url.protocol !== 'https:' || url.origin !== imageOrigin || url.username || url.password
          || !url.pathname.startsWith('/storage/v1/object/')) throw new Error('OpenRouter image is outside configured storage')
      const timeout = timeoutSignal(ENDPOINT_TIMEOUT_MS)
      try {
        const response = await fetchImpl(url.href, { signal: timeout.signal, redirect: 'error' })
        if (!response.ok) throw new Error('OpenRouter image request failed')
        const contentType = response.headers.get('content-type')?.split(';', 1)[0]
        if (!['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(contentType)) {
          throw new Error('OpenRouter image format is unsupported')
        }
        const bytes = await readImageBytes(response)
        const dataUrl = `data:${contentType};base64,${bytes.toString('base64')}`
        return { ...part, image_url: typeof image === 'string' ? dataUrl : { ...image, url: dataUrl } }
      } finally {
        timeout.clear()
      }
    }))
    return { ...message, content }
  }))
}

/** @param {{ status?: number, kind?: string }} [failure] */
export function safeProviderFailureDetail({ status, kind = 'http_error' } = {}) {
  const code = Number.isInteger(status) && status >= 100 && status <= 599 ? ` ${status}` : ''
  const outcome = ['http_error', 'timeout'].includes(kind) ? kind : 'other'
  return `OpenRouter ${outcome}${code}`
}

/** @param {{ schemaApi: any, model: string, taskScope?: string, status?: number, kind?: string }} failure */
export function reportProviderFailure({ schemaApi, model, taskScope = 'text', status, kind = 'http_error' }) {
  if (typeof schemaApi?.rpc !== 'function') return
  try {
    const request = schemaApi.rpc('report_ai_provider_observation', {
      p_model_id: modelKey(model),
      p_provider_slug: 'unknown',
      p_task_scope: taskScope,
      p_reporting_app: 'popcrm',
      p_outcome: kind === 'timeout' ? 'timeout' : kind === 'http_error' ? 'http_error' : 'other',
      p_detail: safeProviderFailureDetail({ status, kind }),
    })
    Promise.resolve(request).catch(() => {})
  } catch {
    // Observation reporting must never change the result of the business call.
  }
}
