/**
 * Runtime reader for the centralized POP Admin Portal AI config (`core.get_app_ai_runtime_config('popcrm')`).
 *
 * Decrypts AES-256-GCM sealed provider keys using `AI_KEY_ENCRYPTION_SECRET`, caches snapshots for
 * 60 minutes, and keeps the last-good snapshot on transient RPC failures.
 */

import crypto from 'node:crypto'
import { errorFields, log } from './log.mjs'

const APP_SLUG = 'popcrm'
export const SHARED_AI_REFRESH_MS = 60 * 60 * 1000
const RETRY_ON_ERROR_MS = 60 * 1000

/**
 * Derives the 32-byte AES-256 key from `AI_KEY_ENCRYPTION_SECRET`.
 * Matches `u2giants/central_admin` `server/src/config.ts#parseEncryptionSecret`.
 */
export function parseEncryptionSecret(secret) {
  const trimmed = String(secret ?? '').trim()
  if (!trimmed) throw new Error('AI_KEY_ENCRYPTION_SECRET is required')
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) return Buffer.from(trimmed, 'hex')
  const b64 = Buffer.from(trimmed, 'base64')
  if (b64.length === 32 && trimmed.length >= 43) return b64
  if (Buffer.byteLength(trimmed, 'utf8') < 32) {
    throw new Error('AI_KEY_ENCRYPTION_SECRET must be at least 32 bytes')
  }
  return Buffer.from(crypto.hkdfSync('sha256', trimmed, 'pop-central-admin', 'ai-provider-keys-v1', 32))
}

/** Decrypts an AES-256-GCM sealed key produced by `u2giants/central_admin`. */
export function unsealApiKey(sealed, secret) {
  const key = parseEncryptionSecret(secret)
  const iv = Buffer.from(sealed.iv_b64, 'base64')
  const authTag = Buffer.from(sealed.auth_tag_b64, 'base64')
  const ciphertext = Buffer.from(sealed.ciphertext_b64, 'base64')
  if (iv.length !== 12) throw new Error('Invalid IV length')
  if (authTag.length !== 16) throw new Error('Invalid auth tag length')
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(authTag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8').trim()
}

/**
 * @typedef {object} SharedAiSnapshot
 * @property {number} fetchedAt
 * @property {Map<string, any>} assignments rows by feature key
 * @property {any[]} pool
 * @property {Map<string, string>} keys provider keys by provider id
 * @property {any[] | null} providerRules
 */

/**
 * @returns {{
 *   refresh: () => Promise<SharedAiSnapshot | null>,
 *   reset: () => void,
 *   getFeatureModel: (featureKey: string) => Promise<string | null>,
 *   getKey: (providerId: string) => Promise<string | null>,
 *   getProviderRules: () => Promise<any[] | null>,
 * }}
 */
export function createSharedAiConfigReader({ loadRpc, getSecret = () => process.env.AI_KEY_ENCRYPTION_SECRET || '' }) {
  /** @type {SharedAiSnapshot | null} */
  let lastGood = null
  let nextRefreshAt = 0
  /** @type {Promise<SharedAiSnapshot | null> | null} */
  let inFlight = null

  /** @returns {SharedAiSnapshot} */
  function buildSnapshot(payload) {
    const assignments = new Map()
    for (const row of payload?.assignments ?? []) {
      if (row?.feature_key) assignments.set(String(row.feature_key).trim(), row)
    }

    const keys = new Map()
    const secret = String(getSecret() ?? '').trim()
    const rawKeys = payload?.keys ?? []
    if (secret && rawKeys.length) {
      for (const row of rawKeys) {
        if (!row?.provider_id || !row?.ciphertext_b64) continue
        try {
          const val = unsealApiKey(row, secret)
          if (val) keys.set(String(row.provider_id).trim().toLowerCase(), val)
        } catch (err) {
          log('warn', 'shared_ai_key_not_decrypted', { provider: row.provider_id, ...errorFields(err) })
        }
      }
    }

    return {
      fetchedAt: Date.now(),
      assignments,
      pool: Array.isArray(payload?.pool) ? payload.pool : [],
      keys,
      providerRules: Array.isArray(payload.provider_rules) ? payload.provider_rules : null,
    }
  }

  async function refresh() {
    if (inFlight) return inFlight
    inFlight = (async () => {
      try {
        const payload = await loadRpc(APP_SLUG)
        if (!payload || typeof payload !== 'object') {
          nextRefreshAt = Date.now() + RETRY_ON_ERROR_MS
          return lastGood
        }
        const complete = Array.isArray(payload.provider_rules)
        if (complete || !Array.isArray(lastGood?.providerRules)) lastGood = buildSnapshot(payload)
        nextRefreshAt = Date.now() + (complete ? SHARED_AI_REFRESH_MS : RETRY_ON_ERROR_MS)
        return lastGood
      } catch (err) {
        log('warn', 'shared_ai_config_refresh_failed', { ...errorFields(err), kept: 'last good settings' })
        nextRefreshAt = Date.now() + RETRY_ON_ERROR_MS
        return lastGood
      } finally {
        inFlight = null
      }
    })()
    return inFlight
  }

  async function snapshot() {
    if (Date.now() < nextRefreshAt) return lastGood
    return refresh()
  }

  return {
    refresh,
    reset() {
      lastGood = null
      nextRefreshAt = 0
      inFlight = null
    },
    async getFeatureModel(featureKey) {
      const snap = await snapshot()
      return snap?.assignments.get(String(featureKey).trim())?.primary_model || null
    },
    async getKey(providerId) {
      const snap = await snapshot()
      return snap?.keys.get(String(providerId).trim().toLowerCase()) || null
    },
    async getProviderRules() {
      const snap = await snapshot()
      return snap?.providerRules ?? null
    },
  }
}
