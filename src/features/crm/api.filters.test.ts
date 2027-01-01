/**
 * Text that ends up in a database filter. The real database library runs here
 * over a fake network, so the assertions read the filter that would be sent.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const network = vi.hoisted(() => vi.fn<typeof fetch>())

vi.mock('@/lib/supabase', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabase: createClient('https://database.example', 'test-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: network },
    }),
  }
})

const { countEmailsMatchingSubject, escapeLike, fetchContactsByDomain, searchCrm, uploadCustomerLogo } = await import('./api')

function sentFilter(table: string, param = 'or') {
  const call = network.mock.calls.find(([input]) => String(input).includes(`/${table}?`))
  return new URL(String(call?.[0])).searchParams.get(param)
}

beforeEach(() => {
  network.mockReset()
  network.mockImplementation(async () =>
    new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }),
  )
})

describe('contacts by domain', () => {
  it('matches the domain and its subdomains', async () => {
    await fetchContactsByDomain(' Acme.com ')
    expect(sentFilter('crm_contact_list')).toBe('(email.ilike."%@acme.com",email.ilike."%.acme.com")')
  })

  it.each([
    ['domain with comma is rejected before query', 'acme.com,id.gt.0'],
    ['domain with bracket is rejected before query', 'acme.com)'],
    ['domain with underscore is rejected before query', 'a_me.com'],
    ['domain with wildcard is rejected before query', '*.com'],
    ['empty domain is rejected before query', ''],
  ])('%s', async (_name, domain) => {
    await expect(fetchContactsByDomain(domain)).rejects.toThrow('is not a valid email domain')
    expect(network).not.toHaveBeenCalled()
  })
})

describe('typed text in a filter', () => {
  it('underscore is escaped', () => {
    expect(escapeLike('a_me.com')).toBe('a\\_me.com')
  })

  it('search escapes like wildcards', async () => {
    await searchCrm('50%_off\\')
    // Each backslash is doubled once more because the value is quoted.
    const pattern = String.raw`"%50\\%\\_off\\\\%"`
    expect(sentFilter('crm_customer_picker_list')).toBe(`(name.ilike.${pattern},display_name.ilike.${pattern})`)
  })

  it('commas, quotes and brackets stay part of the search text', async () => {
    await searchCrm('Acme, "Inc" (US),id.gt.0')
    expect(sentFilter('crm_customer_picker_list')).toContain(String.raw`(name.ilike."%Acme, \"Inc\" (US),id.gt.0%",`)
  })

  it('a typed star is not a wildcard, and alone searches nothing', async () => {
    await searchCrm('*')
    expect(network).not.toHaveBeenCalled()
    await searchCrm('ac*me')
    expect(sentFilter('crm_customer_picker_list')).toContain('name.ilike."%ac me%"')
  })

  it('subject counts escape like wildcards', async () => {
    await countEmailsMatchingSubject('50%_off')
    expect(sentFilter('crm_email_routing_queue', 'subject')).toBe('ilike.%50\\%\\_off%')
  })
})

describe('logo files', () => {
  it('only PNG, JPEG and WebP are sent, named by their type', async () => {
    const svg = new File(['<svg/>'], 'logo.png', { type: 'image/svg+xml' })
    await expect(uploadCustomerLogo('c1', svg)).rejects.toThrow('Choose a PNG, JPEG or WebP image')
    expect(network).not.toHaveBeenCalled()

    const url = await uploadCustomerLogo('c1', new File(['x'], 'logo.svg', { type: 'image/jpeg' }))
    expect(url).toMatch(/\/crm-customer-logos\/c1\/full-logo-\d+\.jpg$/)
  })
})
