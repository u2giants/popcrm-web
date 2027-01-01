import { createClient } from '@supabase/supabase-js'
import { createWorkerBoundaries, fetchWithPolicy, resolveSupabaseKeys, resolveUpstreamSettings } from './lib/worker-foundation.mjs'
import { resolveScaledownMinConfidence } from './lib/scaledown-router.mjs'
import { createSharedAiConfigReader, SHARED_AI_REFRESH_MS } from './lib/shared-ai-config.mjs'
import { createProviderRegistry } from './lib/provider-registry.mjs'

// This identifies domains needing extra evidence. Customer identities come
// from Customer Master Data, never from a name fragment in source code.
const SHARED_ROUTING_DOMAINS = ['ros.com']
const OUTLOOK_CURSOR_PURPOSE = 'microsoft-graph-mail-delta'

// The entry point reuses one state object to retain the process-wide AI cache,
// warning flag and refresh lifecycle. Standalone runtimes get their own state.
export function createRuntimeState() {
  const boundaries = createWorkerBoundaries()
  return {
    env: process.env,
    supabaseUrl: undefined,
    supabaseKeys: /** @type {ReturnType<typeof resolveSupabaseKeys>} */ (undefined),
    sb: undefined,
    crm: undefined,
    core: undefined,
    boundaries,
    fetch: boundaries.fetch,
    sharedRoutingDomains: undefined,
    settings: {
      httpBodyLimits: /** @type {ReturnType<typeof import('./lib/worker-foundation.mjs').resolveHttpBodyLimits>} */ (undefined),
      upstream: /** @type {ReturnType<typeof resolveUpstreamSettings>} */ (undefined),
      scaledownMinConfidence: undefined,
    },
    cache: { reference: new Map() },
    ai: {
      config: /** @type {ReturnType<typeof createSharedAiConfigReader>} */ (undefined),
      providerRegistry: /** @type {ReturnType<typeof createProviderRegistry>} */ (undefined),
      refreshTimer: /** @type {ReturnType<typeof setInterval>} */ (undefined),
      modelRoutes: { at: 0, routes: new Map() },
      scaledownKeyMissingLogged: false,
    },
  }
}

/** @typedef {ReturnType<typeof createRuntimeState>} WorkerRuntime */

/** @param {Record<string, any>} [overrides] test doubles for the client and boundaries */
export function createRuntime(env = process.env, overrides = {}, ctx = createRuntimeState()) {
  // `supabaseClient` swaps the real client for an injected one (tests); every
  // other override feeds the boundaries object as before.
  const { supabaseClient, routingSharedDomains = SHARED_ROUTING_DOMAINS, ...boundaryOverrides } = overrides
  ctx.env = env
  ctx.sharedRoutingDomains = routingSharedDomains
  ctx.supabaseUrl = env.SUPABASE_URL
  ctx.supabaseKeys = resolveSupabaseKeys(env)
  ctx.boundaries = createWorkerBoundaries(boundaryOverrides)
  ctx.fetch = ctx.boundaries.fetch
  ctx.sb = supabaseClient || createClient(ctx.supabaseUrl, ctx.supabaseKeys.serverKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  ctx.crm = (table) => ctx.sb.schema('crm').from(table)
  ctx.core = (table) => ctx.sb.schema('core').from(table)
  if (ctx.ai.refreshTimer) {
    clearInterval(ctx.ai.refreshTimer)
    ctx.ai.refreshTimer = null
  }
  ctx.ai.config = createSharedAiConfigReader({
    getSecret: () => ctx.env.AI_KEY_ENCRYPTION_SECRET || '',
    loadRpc: async (slug) => {
      const schemaApi = ctx.sb?.schema?.('core')
      if (typeof schemaApi?.rpc !== 'function') return null
      const { data, error } = await schemaApi.rpc('get_app_ai_runtime_config', { p_app_slug: slug })
      if (error) throw new Error(error.message)
      return data
    },
  })
  let imageOrigin = null
  try { imageOrigin = new URL(ctx.supabaseUrl).origin } catch { /* Image fetching stays disabled without a configured origin. */ }
  ctx.ai.providerRegistry = createProviderRegistry({ fetchImpl: ctx.boundaries.fetch, imageOrigin })
  ctx.ai.refreshTimer = setInterval(() => {
    void ctx.ai.config.refresh()
  }, SHARED_AI_REFRESH_MS)
  ctx.ai.refreshTimer.unref?.()
  ctx.settings.upstream = resolveUpstreamSettings(env)
  ctx.settings.scaledownMinConfidence = resolveScaledownMinConfidence(env.SCALEDOWN_ROUTING_MIN_CONFIDENCE)
  if (!boundaryOverrides.graphCursorStore) {
    ctx.boundaries.graphCursorStore = createGraphCursorStore(ctx.sb)
  }
  // A fresh runtime must not serve a previous run's cached reference data.
  ctx.cache.reference.clear()
  return ctx
}

function cursorRpcResult(result, operation) {
  if (!result?.error) return result?.data
  /** @type {Error & { code?: string }} */
  const error = new Error(`Outlook cursor ${operation} failed`)
  error.code = result.error.code
  throw error
}

export function createGraphCursorStore(client) {
  return {
    load: async (cursorKey) => cursorRpcResult(
      await client.schema('crm').rpc('load_worker_delta_cursor', { p_cursor_key: cursorKey }),
      'load',
    ),
    save: async ({ cursorKey, mailbox, deltaLink, expectedVersion }) => cursorRpcResult(
      await client.schema('crm').rpc('save_worker_delta_cursor', {
        p_cursor_key: cursorKey,
        p_purpose: OUTLOOK_CURSOR_PURPOSE,
        p_owner_identity: mailbox,
        p_delta_link: deltaLink,
        p_expected_version: expectedVersion,
      }),
      'save',
    ),
  }
}

/**
 * @param {WorkerRuntime} ctx
 * @param {string} operation
 * @param {string} url
 * @param {RequestInit} init
 * @param {{ timeoutMs?: number, retryTransient?: boolean }} [options]
 */
export function upstreamFetch(ctx, operation, url, init, { timeoutMs, retryTransient = false } = {}) {
  return fetchWithPolicy(ctx.fetch, url, init, {
    operation,
    timeoutMs,
    retryTransient,
    maxAttempts: retryTransient ? ctx.settings.upstream.UPSTREAM_MAX_ATTEMPTS : 1,
    baseDelayMs: ctx.settings.upstream.UPSTREAM_RETRY_BASE_DELAY_MS,
    maxDelayMs: ctx.settings.upstream.UPSTREAM_RETRY_MAX_DELAY_MS,
    retryWaitBudgetMs: ctx.settings.upstream.UPSTREAM_RETRY_WAIT_BUDGET_MS,
  })
}
