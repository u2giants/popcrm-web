import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyIgnoreRules } from './jobs/ignore-rules.mjs'
import { createRuntime } from './runtime.mjs'
import { main } from './crm-worker-supabase.mjs'
import { matchOpportunity } from './routing/match.mjs'
import { routeEmail } from './routing/route-email.mjs'
import { createFakeSupabase } from './lib/fake-supabase.mjs'

// #66: routing must consider every open program and every classified customer
// domain, however many rows sit behind the server's row ceiling. The PostgREST
// server caps any single response, so both reads page with the keyset
// fetchAllRows helper; each test puts the decisive row past the old fixed
// limits (1000 programs / 10000 domains) and proves it is still considered.

const BASE_ENV = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'test-only-service-key',
}

describe('open-program read for routing (#66)', () => {
  it('considers all 2,500 open programs when no customer is known', async () => {
    const programs = Array.from({ length: 2500 }, (_, index) => ({
      id: `opp-${String(index).padStart(4, '0')}`,
      name: `Program ${index}`,
      company_id: null,
      department_id: null,
      sales_order_number: null,
      production_po_number: null,
      stage: 'OPEN',
    }))
    programs[2400].sales_order_number = '998877'
    const fake = createFakeSupabase({ tables: { 'crm.opportunity': programs } })
    const ctx = createRuntime(BASE_ENV, { supabaseClient: fake })

    const result = await matchOpportunity(ctx, { retailer: null, department: null, subject: 'Re: spring order SO-998877 update', bodyText: '' })

    // Row 2400 sits far past the old .limit(1000) subset; matching it proves
    // the whole set was read.
    expect(result).toMatchObject({ method: 'SALES_ORDER_NUMBER', row: { id: 'opp-2400' } })
    // The read walked keyset pages (2,500 rows / 500 per page), not one call.
    const reads = fake.calls.filter((call) => call.table === 'opportunity' && call.op === 'select')
    expect(reads.length).toBeGreaterThanOrEqual(5)
  })
})

describe('classified-domain read for routing (#66)', () => {
  it('treats mail from a domain classified past 10,000 rows as customer mail', async () => {
    const domains = Array.from({ length: 10500 }, (_, index) => ({
      id: `dom-${String(index).padStart(5, '0')}`,
      domain: `customer-${String(index).padStart(5, '0')}.example`,
      status: 'ACTIVE_CUSTOMER',
    }))
    const fake = createFakeSupabase({ tables: { 'crm.ingested_domain': domains } })
    const ctx = createRuntime(BASE_ENV, { supabaseClient: fake })

    const route = await routeEmail(ctx, {
      subject: 'Spring line review',
      bodyText: '',
      addresses: ['buyer@customer-10499.example'],
    })

    // The classifying domain is row 10,499, past the old .limit(10000) subset:
    // the message must not be skipped as having no customer domain.
    expect(route).toMatchObject({ routing_status: 'UNROUTED' })
    expect(route.routing_method).not.toBe('NO_CUSTOMER_DOMAIN')
    const reads = fake.calls.filter((call) => call.table === 'ingested_domain' && call.op === 'select')
    expect(reads.length).toBeGreaterThanOrEqual(21)
  })
})

// #112: the customer and ignore-rule reads asked for up to 5,000 rows (1,000
// for the AI options) in one response. The decisive row sits past that.
describe('customer and ignore-rule reads for routing (#112)', () => {
  const ROWS = 5200
  const LAST = ROWS - 1
  const CLASSIFIED = { id: 'dom-1', domain: 'classified.example', status: 'ACTIVE_CUSTOMER' }

  afterEach(() => vi.unstubAllEnvs())

  function manyCustomers() {
    return Array.from({ length: ROWS }, (_, index) => ({
      id: `customer-${String(index).padStart(4, '0')}`,
      name: `Filler ${index}`,
      domain: null,
      routing_aliases: `filler-alias-${index}-end`,
      customer_status: 'ACTIVE_CUSTOMER',
    }))
  }

  function selects(fake, table) {
    return fake.calls.filter((call) => call.table === table && call.op === 'select')
  }

  function scaledownFetch() {
    return vi.fn(async () => new Response(JSON.stringify({ answers: {} }), { status: 200 }))
  }

  it('matches a customer name beyond the first page', async () => {
    const customers = manyCustomers()
    customers[LAST].name = 'Zephyr Outfitters'
    const fake = createFakeSupabase({ tables: { 'core.customer': customers, 'crm.ingested_domain': [CLASSIFIED] } })
    const ctx = createRuntime(BASE_ENV, { supabaseClient: fake })

    const route = await routeEmail(ctx, { subject: 'Zephyr Outfitters line review', bodyText: '', sender: 'staff@popcre.com', addresses: ['buyer@classified.example'] })

    expect(route).toEqual({ routing_status: 'COMPANY_ONLY', routing_method: 'COMPANY_NAME_FUZZY', retailer: customers[LAST].id })
  })

  it('matches an alias beyond the first page', async () => {
    const customers = manyCustomers()
    customers[LAST].routing_aliases = 'zephyr'
    const fake = createFakeSupabase({ tables: { 'core.customer': customers } })
    const ctx = createRuntime(BASE_ENV, { supabaseClient: fake })

    const route = await routeEmail(ctx, { subject: 'Zephyr line review', bodyText: '', sender: 'staff@popcre.com', addresses: ['someone@gmail.com'] })

    expect(route).toEqual({ routing_status: 'COMPANY_ONLY', routing_method: 'SUBJECT_ALIAS', retailer: customers[LAST].id })
  })

  it('applies a subject rule beyond the first page on arrival and in the sweep', async () => {
    const rules = Array.from({ length: ROWS }, (_, index) => ({
      id: `rule-${String(index).padStart(4, '0')}`,
      pattern: index === LAST ? 'weekly digest' : `filler-pattern-${index}-end`,
      match_type: 'CONTAINS',
      rule_type: 'SUBJECT',
    }))
    const fake = createFakeSupabase({
      tables: {
        'crm.ignore_rule': rules,
        'crm.ingested_domain': [CLASSIFIED],
        'crm.email_message': [{ id: 'email-1', subject: 'Weekly digest', routing_status: 'UNROUTED' }],
      },
    })
    const ctx = createRuntime(BASE_ENV, { supabaseClient: fake })

    const route = await routeEmail(ctx, { subject: 'Weekly digest', bodyText: '', addresses: ['buyer@classified.example'] })
    await applyIgnoreRules(ctx)

    expect(route).toEqual({ routing_status: 'SKIPPED', routing_method: 'AUTO_SKIP' })
    expect(fake.rows.get('crm.email_message')[0].routing_status).toBe('SKIPPED')
  })

  it('offers every customer to the AI fallback, sorted by name', async () => {
    const customers = manyCustomers()
    customers[0].name = 'Zephyr Outfitters'
    customers[LAST].name = 'Acorn Outfitters'
    const fake = createFakeSupabase({ tables: { 'core.customer': customers, 'crm.ingested_domain': [CLASSIFIED] } })
    const fetch = scaledownFetch()
    const ctx = createRuntime({ ...BASE_ENV, SCALEDOWN_API_KEY: 'test-only-key' }, { supabaseClient: fake, fetch })

    await routeEmail(ctx, { subject: 'Unrelated words', bodyText: '', addresses: ['buyer@classified.example'] })

    const options = Object.keys(JSON.parse(fetch.mock.calls[0][1].body).questions.retailer.criteria)
    // Every customer, then the "none of these" option.
    expect(options).toHaveLength(ROWS + 1)
    expect(options[0]).toBe('Acorn Outfitters')
    expect(options.at(-2)).toBe('Zephyr Outfitters')
  })

  it('reads the reference lists once for several messages', async () => {
    const fake = createFakeSupabase({
      tables: { 'core.customer': manyCustomers().slice(0, 3), 'crm.ingested_domain': [CLASSIFIED] },
    })
    const ctx = createRuntime({ ...BASE_ENV, SCALEDOWN_API_KEY: 'test-only-key' }, { supabaseClient: fake, fetch: scaledownFetch() })
    const message = { subject: 'Unrelated words', bodyText: '', addresses: ['buyer@classified.example'] }

    await routeEmail(ctx, message)
    const afterFirst = selects(fake, 'customer').length
    await routeEmail(ctx, message)

    expect(selects(fake, 'customer')).toHaveLength(afterFirst)
    expect(selects(fake, 'ignore_rule')).toHaveLength(1)
  })

  it('reroute honours CRM_REROUTE_AI from the injected environment', async () => {
    async function aiCallsDuringReroute(injected, ambient) {
      vi.stubEnv('CRM_REROUTE_AI', ambient)
      const fake = createFakeSupabase({
        tables: {
          'core.customer': manyCustomers().slice(0, 3),
          'crm.ingested_domain': [CLASSIFIED],
          'crm.email_message': [{
            id: 'email-1', subject: 'Unrelated words', body_preview: '', sender: 'buyer@classified.example',
            recipients: '', routing_status: 'UNROUTED', routing_method: null, company_id: null,
          }],
        },
      })
      const fetch = scaledownFetch()
      const env = { ...BASE_ENV, SCALEDOWN_API_KEY: 'test-only-key', ...injected }
      await main(['node', 'worker', 'reroute'], env, { supabaseClient: fake, fetch })
      return fetch.mock.calls.length
    }

    expect(await aiCallsDuringReroute({ CRM_REROUTE_AI: 'true' }, 'false')).toBe(1)
    expect(await aiCallsDuringReroute({}, 'true')).toBe(0)
  })
})
