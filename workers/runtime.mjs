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

/** @typedef {ReturnType<typeof createRuntime>} WorkerRuntime */

/** @param {Record<string, any>} [overrides] test doubles for the client and boundaries */
export function createRuntime(env = process.env, overrides = {}) {
  const { supabaseClient, routingSharedDomains = SHARED_ROUTING_DOMAINS, ...boundaryOverrides } = overrides
  const supabaseUrl = env.SUPABASE_URL
  const supabaseKeys = resolveSupabaseKeys(env)
  const boundaries = createWorkerBoundaries(boundaryOverrides)
  const sb = supabaseClient || createClient(supabaseUrl, supabaseKeys.serverKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const config = createSharedAiConfigReader({
    getSecret: () => env.AI_KEY_ENCRYPTION_SECRET || '',
    loadRpc: async (slug) => {
      const schemaApi = sb?.schema?.('core')
      if (typeof schemaApi?.rpc !== 'function') return null
      const { data, error } = await schemaApi.rpc('get_app_ai_runtime_config', { p_app_slug: slug })
      if (error) throw new Error(error.message)
      return data
    },
  })
  let imageOrigin = null
  try { imageOrigin = new URL(supabaseUrl).origin } catch { /* Image fetching stays disabled without a configured origin. */ }
  const providerRegistry = createProviderRegistry({ fetchImpl: boundaries.fetch, imageOrigin })
  const settings = {
    upstream: resolveUpstreamSettings(env),
    scaledownMinConfidence: resolveScaledownMinConfidence(env.SCALEDOWN_ROUTING_MIN_CONFIDENCE),
  }
  if (!boundaryOverrides.graphCursorStore) {
    boundaries.graphCursorStore = createGraphCursorStore(sb)
  }
  const refreshTimer = setInterval(() => {
    void config.refresh()
  }, SHARED_AI_REFRESH_MS)
  refreshTimer.unref?.()

  return {
    env, supabaseUrl, supabaseKeys, sb, boundaries, settings,
    fetch: boundaries.fetch,
    crm: (table) => sb.schema('crm').from(table),
    core: (table) => sb.schema('core').from(table),
    sharedRoutingDomains: [...routingSharedDomains],
    cache: { reference: new Map() },
    ai: {
      config, providerRegistry, refreshTimer,
      modelRoutes: { at: 0, routes: new Map() },
      scaledownKeyMissingLogged: false,
    },
  }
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
