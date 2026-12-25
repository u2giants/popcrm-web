import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const createClient = vi.hoisted(() => vi.fn(() => ({})))
vi.mock('@supabase/supabase-js', () => ({ createClient }))

const PUBLISHABLE = 'sb_publishable_test-only'
const oldStyleKey = (role: string) => `eyJ0ZXN0.${btoa(JSON.stringify({ role }))}.test-only`

async function load(env: { publishable?: string; anon?: string }) {
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', env.publishable ?? '')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', env.anon ?? '')
  return import('./supabase')
}

const usedKey = () => (createClient.mock.calls as unknown[][])[0]?.[1]

beforeEach(() => {
  vi.resetModules()
  createClient.mockClear()
  vi.stubEnv('VITE_SUPABASE_URL', 'https://test.supabase.co')
})
afterEach(() => vi.unstubAllEnvs())

describe('website Supabase key (#127)', () => {
  it('prefers the new key name and falls back to the old', async () => {
    await load({ publishable: PUBLISHABLE, anon: oldStyleKey('anon') })
    expect(usedKey()).toBe(PUBLISHABLE)

    vi.resetModules()
    createClient.mockClear()
    await load({ anon: oldStyleKey('anon') })
    expect(usedKey()).toBe(oldStyleKey('anon'))
  })

  it.each([
    ['a new secret key', { publishable: 'sb_secret_test-only' }],
    ['an old service_role key', { publishable: oldStyleKey('service_role') }],
    ['a service_role key under the old name', { anon: oldStyleKey('service_role') }],
  ])('refuses a server key in the browser: %s', async (_label, env) => {
    const error = await load(env).then(() => null, (e: Error) => e)
    expect(error?.message).toMatch(/server key/)
    expect(error?.message).not.toContain(Object.values(env)[0])
    expect(createClient).not.toHaveBeenCalled()
  })

  it('names the missing setting when neither key is set', async () => {
    await expect(load({})).rejects.toThrow(/VITE_SUPABASE_PUBLISHABLE_KEY/)
    expect(createClient).not.toHaveBeenCalled()
  })
})
