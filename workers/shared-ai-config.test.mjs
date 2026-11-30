import crypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createSharedAiConfigReader, parseEncryptionSecret, unsealApiKey } from './lib/shared-ai-config.mjs'

function sealForTest(plaintext, secretHex) {
  const key = parseEncryptionSecret(secretHex)
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  return {
    ciphertext_b64: ciphertext.toString('base64'),
    iv_b64: iv.toString('base64'),
    auth_tag_b64: cipher.getAuthTag().toString('base64'),
  }
}

describe('popcrm shared-ai-config', () => {
  const secretHex = 'b'.repeat(64)

  it('unseals AES-256-GCM keys and caches feature assignments across transient RPC failures', async () => {
    let calls = 0
    const reader = createSharedAiConfigReader({
      getSecret: () => secretHex,
      loadRpc: async (slug) => {
        expect(slug).toBe('popcrm')
        calls += 1
        if (calls === 2) throw new Error('supabase timeout')
        return {
          app_slug: 'popcrm',
          assignments: [
            { feature_key: 'email_routing_model', primary_model: 'google/gemini-3-flash' },
            { feature_key: 'opportunity_summary_model', primary_model: 'openai/gpt-5.4' },
          ],
          keys: [
            { provider_id: 'openrouter', ...sealForTest('sk-or-v1-popcrm-secret', secretHex) },
          ],
          provider_rules: [{ model_id: 'z-ai/glm-5.3-flash', provider_slug: 'relace/fp4', status: 'block', task_scope: 'vision_tagging' }],
        }
      },
    })

    expect(await reader.getFeatureModel('email_routing_model')).toBe('google/gemini-3-flash')
    expect(await reader.getFeatureModel('opportunity_summary_model')).toBe('openai/gpt-5.4')
    expect(await reader.getKey('openrouter')).toBe('sk-or-v1-popcrm-secret')
    expect(await reader.getProviderRules()).toEqual([{ model_id: 'z-ai/glm-5.3-flash', provider_slug: 'relace/fp4', status: 'block', task_scope: 'vision_tagging' }])
    expect(calls).toBe(1)

    await reader.refresh()
    expect(calls).toBe(2)
    expect(await reader.getFeatureModel('email_routing_model')).toBe('google/gemini-3-flash')
    expect(await reader.getKey('openrouter')).toBe('sk-or-v1-popcrm-secret')
    expect(await reader.getProviderRules()).toEqual([{ model_id: 'z-ai/glm-5.3-flash', provider_slug: 'relace/fp4', status: 'block', task_scope: 'vision_tagging' }])
  })

  it('distinguishes missing and empty provider snapshots and retains rules on a partial refresh', async () => {
    const rule = { model_id: 'z-ai/glm-5.3-flash', provider_slug: 'relace/fp4', status: 'block', task_scope: '*' }
    const assignment = { feature_key: 'opportunity_summary_model', primary_model: 'openai/gpt-5.4' }
    const snapshots = [{}, { assignments: [assignment], provider_rules: [rule] }, {}, { provider_rules: [] }]
    const reader = createSharedAiConfigReader({ loadRpc: async () => snapshots.shift() })
    expect(await reader.getProviderRules()).toBeNull()
    await reader.refresh()
    expect(await reader.getProviderRules()).toEqual([rule])
    await reader.refresh()
    expect(await reader.getProviderRules()).toEqual([rule])
    expect(await reader.getFeatureModel('opportunity_summary_model')).toBe('openai/gpt-5.4')
    await reader.refresh()
    expect(await reader.getProviderRules()).toEqual([])
  })

  it('unsealApiKey rejects tampered auth tags', () => {
    const sealed = sealForTest('sk-or-v1-tamper-check', secretHex)
    sealed.auth_tag_b64 = Buffer.alloc(16, 0).toString('base64')
    expect(() => unsealApiKey(sealed, secretHex)).toThrow()
  })
})
