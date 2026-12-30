import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const createClient = vi.hoisted(() => vi.fn(() => ({})))
vi.mock('@supabase/supabase-js', () => ({ createClient }))

const PUBLISHABLE = 'sb_publishable_test-only'
const oldStyleKey = (role: string) => `eyJ0ZXN0.${btoa(JSON.stringify({ role }))}.test-only`

async function load(publishable = '') {
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', publishable)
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
  it('uses the publishable key', async () => {
    await load(PUBLISHABLE)
    expect(usedKey()).toBe(PUBLISHABLE)
  })

  it.each([
    ['a new secret key', 'sb_secret_test-only'],
    ['an old service_role key', oldStyleKey('service_role')],
  ])('refuses a server key in the browser: %s', async (_label, value) => {
    const error = await load(value).then(() => null, (e: Error) => e)
    expect(error?.message).toMatch(/server key/)
    expect(error?.message).not.toContain(value)
    expect(createClient).not.toHaveBeenCalled()
  })

  it('names the missing setting when the key is unset', async () => {
    await expect(load()).rejects.toThrow(/VITE_SUPABASE_PUBLISHABLE_KEY/)
    expect(createClient).not.toHaveBeenCalled()
  })
})
