import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { createClient } from '@supabase/supabase-js'
import { createWorkerBoundaries, resolveSupabaseKeys, resolveUpstreamSettings } from './lib/worker-foundation.mjs'
import { resolveScaledownMinConfidence } from './lib/scaledown-router.mjs'
import { createSharedAiConfigReader, SHARED_AI_REFRESH_MS } from './lib/shared-ai-config.mjs'
import { createProviderRegistry } from './lib/provider-registry.mjs'
import { createGraphCursorStore } from './jobs/outlook.mjs'

// This identifies domains needing extra evidence. Customer identities come
// from Customer Master Data, never from a name fragment in source code.
const SHARED_ROUTING_DOMAINS = ['ros.com']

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

// The commit this code was built from. Dockerfile.worker bakes it into the
// image; a run straight from a checkout has none and says so.
export function workerCommit(env = process.env) {
  return env.CRM_WORKER_COMMIT?.trim() || 'unknown'
}

export function loadEnvironmentFile(env = process.env) {
  const file = env.CRM_WORKER_ENV_FILE || env.POPPIM_ENV_FILE
  if (!file) return
  for (const [key, value] of Object.entries(parseEnv(readFileSync(file, 'utf8')))) {
    env[key] ??= value
  }
}

export { upstreamFetch } from './lib/worker-foundation.mjs'
export { createGraphCursorStore } from './jobs/outlook.mjs'
