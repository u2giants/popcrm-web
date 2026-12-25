import { describe, expect, it } from 'vitest'
import { applyIgnoreRules, initializeRuntime, matchOpportunity, routeEmail } from './crm-worker-supabase.mjs'
import { createFakeSupabase } from './lib/fake-supabase.mjs'

// #71 step 3: characterisation tests for the two functions that decide
// routing. They pin today's decision table — domain match, thread-domain
// match, PO match, no match, skipped — so later changes to routing are
// deliberate. Everything runs against an injected in-memory fake client; no
// real environment is touched.

const BASE_ENV = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'test-only-service-key',
}

const CUSTOMER_A = {
  id: 'customer-a',
  name: 'Customer A',
  domain: 'customer-a.example',
  routing_aliases: null,
  customer_status: 'ACTIVE_CUSTOMER',
}
const CUSTOMER_B = {
  id: 'customer-b',
  name: 'Customer B',
  domain: 'customer-b.example',
  routing_aliases: null,
  customer_status: 'ACTIVE_CUSTOMER',
}

describe('routeEmail decision table', () => {
  it('routes by sender email domain to the owning customer', async () => {
    const fake = createFakeSupabase({ tables: { 'core.customer': [CUSTOMER_A] } })
    initializeRuntime(BASE_ENV, { supabaseClient: fake })
    const route = await routeEmail({
      subject: 'Spring line review',
      bodyText: '',
      addresses: ['buyer@customer-a.example'],
    })
    expect(route).toEqual({
      routing_status: 'COMPANY_ONLY',
      routing_method: 'EMAIL_DOMAIN',
      retailer: 'customer-a',
    })
  })

  it('routes by a customer domain quoted in the thread body', async () => {
    const fake = createFakeSupabase({ tables: { 'core.customer': [CUSTOMER_B] } })
    initializeRuntime(BASE_ENV, { supabaseClient: fake })
    const route = await routeEmail({
      subject: 'Fwd: Spring line review',
      bodyText: 'From: buyer@customer-b.example\n\nQuoted thread text follows.',
      addresses: ['someone@gmail.com'],
    })
    expect(route).toEqual({
      routing_status: 'COMPANY_ONLY',
      routing_method: 'THREAD_EMAIL_DOMAIN',
      retailer: 'customer-b',
    })
  })

  it('routes to the program whose PO number appears in the message', async () => {
    const fake = createFakeSupabase({
      tables: {
        'core.customer': [CUSTOMER_A],
        'crm.opportunity': [{
          id: 'opp-1',
          name: 'Spring line',
          stage: 'OPEN',
          company_id: 'customer-a',
          department_id: null,
          production_po_number: '123456',
          sales_order_number: null,
        }],
      },
    })
    initializeRuntime(BASE_ENV, { supabaseClient: fake })
    const route = await routeEmail({
      subject: 'Order confirmation',
      bodyText: 'Please find PO-123456 attached.',
      addresses: ['buyer@customer-a.example'],
    })
    expect(route).toEqual({
      routing_status: 'ROUTED',
      routing_method: 'PO_NUMBER',
      opportunity: 'opp-1',
      retailer: 'customer-a',
      department: null,
    })
  })

  it('leaves customer mail unmatched by anything as unrouted with no method', async () => {
    const fake = createFakeSupabase({
      tables: {
        'crm.ingested_domain': [{ id: 'dom-1', domain: 'classified.example', status: 'ACTIVE_CUSTOMER' }],
      },
    })
    initializeRuntime(BASE_ENV, { supabaseClient: fake })
    const route = await routeEmail({
      subject: 'Spring line review',
      bodyText: '',
      addresses: ['buyer@classified.example'],
    })
    expect(route).toEqual({ routing_status: 'UNROUTED', routing_method: null })
  })

  it('skips mail whose subject matches a subject ignore rule', async () => {
    const fake = createFakeSupabase({
      tables: {
        'crm.ignore_rule': [{ id: 'rule-1', pattern: 'newsletter', match_type: 'CONTAINS', rule_type: 'SUBJECT' }],
      },
    })
    initializeRuntime(BASE_ENV, { supabaseClient: fake })
    const route = await routeEmail({
      subject: 'RE: Monthly newsletter',
      bodyText: '',
      addresses: ['buyer@customer-a.example'],
    })
    expect(route).toEqual({ routing_status: 'SKIPPED', routing_method: 'AUTO_SKIP' })
  })

  it('skips mail with no customer domain at all as not customer-related', async () => {
    const fake = createFakeSupabase({})
    initializeRuntime(BASE_ENV, { supabaseClient: fake })
    const route = await routeEmail({
      subject: 'Cold outreach',
      bodyText: '',
      addresses: ['stranger@unknown.example'],
    })
    expect(route).toEqual({ routing_status: 'SKIPPED', routing_method: 'NO_CUSTOMER_DOMAIN' })
  })
})

describe('subject ignore rules agree on arrival and in the sweep (#112)', () => {
  // Runs one subject through both rule paths and returns what each decided.
  async function decideBothWays(rule, subject) {
    const fake = createFakeSupabase({
      tables: {
        'core.customer': [CUSTOMER_A],
        'crm.ignore_rule': [{ id: 'rule-1', rule_type: 'SUBJECT', ...rule }],
        'crm.email_message': [{ id: 'email-1', subject, routing_status: 'UNROUTED' }],
      },
    })
    initializeRuntime(BASE_ENV, { supabaseClient: fake })
    const route = await routeEmail({ subject, bodyText: '', addresses: ['buyer@customer-a.example'] })
    await applyIgnoreRules()
    return { arrival: route.routing_status, sweep: fake.rows.get('crm.email_message')[0].routing_status }
  }

  it.each(['CONTAINS', 'STARTS_WITH', 'EXACT'])('a padded subject rule skips mail on arrival and in the sweep (%s)', async (match_type) => {
    expect(await decideBothWays({ pattern: ' Weekly Digest ', match_type }, 'Weekly digest'))
      .toEqual({ arrival: 'SKIPPED', sweep: 'SKIPPED' })
  })

  it.each(['', '   ', null])('a blank subject rule never matches (%j)', async (pattern) => {
    for (const match_type of ['CONTAINS', 'STARTS_WITH', 'EXACT']) {
      // The empty subject is the hostile case for EXACT.
      for (const subject of ['Spring line review', '']) {
        expect(await decideBothWays({ pattern, match_type }, subject))
          .toEqual({ arrival: 'COMPANY_ONLY', sweep: 'UNROUTED' })
      }
    }
  })

  it('reply prefixes are ignored by both rule paths', async () => {
    expect(await decideBothWays({ pattern: 'weekly digest', match_type: 'EXACT' }, 'RE: Fwd: FW: re: Weekly digest'))
      .toEqual({ arrival: 'SKIPPED', sweep: 'SKIPPED' })
  })
})

describe('a customer is matched only by its real domain (#99)', () => {
  const customer = (id, domain, routing_aliases = null) =>
    ({ id, name: `Name ${id}`, domain, routing_aliases, customer_status: 'ACTIVE_CUSTOMER' })
  // The classified domain keeps unmatched mail out of the skip path.
  async function routed(customers, address, extra = {}) {
    const fake = createFakeSupabase({
      tables: {
        'core.customer': customers,
        'crm.ingested_domain': [{ id: 'dom-1', domain: 'classified.example', status: 'ACTIVE_CUSTOMER' }],
      },
    })
    initializeRuntime(BASE_ENV, { supabaseClient: fake })
    return routeEmail({ subject: 'Hello', bodyText: '', addresses: [address, 'x@classified.example'], ...extra })
  }
  const UNROUTED = { routing_status: 'UNROUTED', routing_method: null }

  it('rejects a sender whose domain is only contained in a customer domain or alias', async () => {
    const customers = [customer('smart', 'smart.example', 'smart.onhost.example')]
    for (const address of ['a@art.example', 'a@onhost.example', 'a@host.example', 'a@other.onhost.example']) {
      expect(await routed(customers, address)).toEqual(UNROUTED)
    }
  })

  it('rejects a contained domain quoted in the thread body', async () => {
    expect(await routed([customer('smart', 'smart.example')], 'a@gmail.com', { bodyText: 'From: a@art.example' })).toEqual(UNROUTED)
  })

  it('accepts a subdomain of the domain or of an alias', async () => {
    const customers = [customer('smart', 'smart.example', 'smart.onhost.example')]
    for (const address of ['a@mail.smart.example', 'a@eu.smart.onhost.example']) {
      expect((await routed(customers, address)).retailer).toBe('smart')
    }
  })

  it('leaves ambiguous domains unmatched', async () => {
    expect(await routed([customer('one', 'shared.example'), customer('two', 'shared.example')], 'a@shared.example')).toEqual(UNROUTED)
    expect(await routed([customer('one', null, 'shared.example'), customer('two', null, 'shared.example')], 'a@shared.example')).toEqual(UNROUTED)
  })

  it('breaks a tie by the exact alias, then the exact own domain', async () => {
    const parent = customer('parent', 'acme.example')
    const region = customer('region', 'eu.acme.example')
    expect((await routed([parent, region], 'a@eu.acme.example')).retailer).toBe('region')
    expect((await routed([parent, region], 'a@us.acme.example')).retailer).toBe('parent')
    expect((await routed([parent, customer('alias', null, 'acme.example')], 'a@acme.example')).retailer).toBe('alias')
  })

  it('does not treat a truncated page as unique', async () => {
    // The second owner sits far past any single page of customers.
    const filler = Array.from({ length: 1200 }, (_, i) => customer(`b-${String(i).padStart(4, '0')}`, `shared.example.filler-${i}.test`))
    const customers = [customer('a-first', 'shared.example'), ...filler, customer('z-last', 'shared.example')]
    expect(await routed(customers, 'a@shared.example')).toEqual(UNROUTED)
  })

  it('counts a subdomain of a classified domain as customer mail, not a look-alike', async () => {
    const fake = createFakeSupabase({ tables: { 'crm.ingested_domain': [{ id: 'd', domain: 'smart.example', status: 'ACTIVE_CUSTOMER' }] } })
    initializeRuntime(BASE_ENV, { supabaseClient: fake })
    const status = async (address) => (await routeEmail({ subject: 'Hello', bodyText: '', addresses: [address] })).routing_status
    expect(await status('a@eu.mail.smart.example')).toBe('UNROUTED')
    expect(await status('a@art.example')).toBe('SKIPPED')
  })
})

describe('matchOpportunity decision table', () => {
  it('returns null when nothing matches', async () => {
    const fake = createFakeSupabase({
      tables: {
        'crm.opportunity': [{
          id: 'opp-1',
          name: 'Winter line',
          stage: 'OPEN',
          company_id: 'customer-a',
          department_id: null,
          sales_order_number: null,
          production_po_number: null,
        }],
      },
    })
    initializeRuntime(BASE_ENV, { supabaseClient: fake })
    const result = await matchOpportunity({ retailer: null, department: null, searchText: 'Completely unrelated note' })
    expect(result).toBeNull()
  })

  it('matches a sales order number among open programs', async () => {
    const fake = createFakeSupabase({
      tables: {
        'crm.opportunity': [{
          id: 'opp-1',
          name: 'Spring line',
          stage: 'OPEN',
          company_id: 'customer-a',
          department_id: null,
          sales_order_number: '987654',
          production_po_number: null,
        }],
      },
    })
    initializeRuntime(BASE_ENV, { supabaseClient: fake })
    const result = await matchOpportunity({ retailer: null, department: null, searchText: 'Shipping SO-987654 went out' })
    expect(result).toEqual({
      method: 'SALES_ORDER_NUMBER',
      row: { id: 'opp-1', retailer: 'customer-a', department: null },
    })
  })
})
