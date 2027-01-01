import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRuntime } from './runtime.mjs'
import { main } from './crm-worker-supabase.mjs'
import { routeEmail } from './routing/route-email.mjs'
import { createFakeSupabase } from './lib/fake-supabase.mjs'

// #69 step 1: contact sync checks for the company link, not just the contact;
// every route result sets routing_method explicitly (null when none); the
// mailbox variable is required for outlook-ingest (covered in
// worker-foundation.test.mjs). All behaviour runs against an injected
// in-memory fake client; no real environment is touched.

const BASE_ENV = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'test-only-service-key',
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('contact sync backfills missing company links (#69)', () => {
  const emailRow = {
    id: 'email-1',
    subject: 'Spring line review',
    sender: 'buyer@customer-a.example',
    recipients: '',
  }
  const customer = {
    id: 'customer-a',
    name: 'Customer A',
    domain: 'customer-a.example',
    routing_aliases: null,
    customer_status: 'ACTIVE_CUSTOMER',
  }

  it('creates the missing link for an existing contact on the next run', async () => {
    // The contact exists (an earlier run created it) but the link write never
    // landed, so the contact sat unlinked forever.
    const fake = createFakeSupabase({
      tables: {
        'crm.email_message': [emailRow],
        'core.customer': [customer],
        'core.contact': [{ id: 'contact-1', full_name: 'Buyer', email: 'buyer@customer-a.example' }],
        'core.contact_company': [],
      },
    })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await main(['node', 'worker', 'contact-sync'], BASE_ENV, { supabaseClient: fake })
    } finally {
      logSpy.mockRestore()
    }
    const linkWrites = fake.calls.filter((call) => call.table === 'contact_company' && call.op === 'upsert')
    expect(linkWrites).toHaveLength(1)
    expect(linkWrites[0].payload).toMatchObject({
      contact_id: 'contact-1',
      company_id: 'customer-a',
      relationship_type: 'buyer',
      scope: 'COMPANY_WIDE',
    })
    // No duplicate contact was created for the existing address.
    expect(fake.calls.filter((call) => call.table === 'contact' && call.op === 'insert')).toHaveLength(0)
  })

  it('creates the contact and the link together on a first run', async () => {
    const fake = createFakeSupabase({
      tables: {
        'crm.email_message': [emailRow],
        'core.customer': [customer],
      },
    })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await main(['node', 'worker', 'contact-sync'], BASE_ENV, { supabaseClient: fake })
    } finally {
      logSpy.mockRestore()
    }
    const contactWrites = fake.calls.filter((call) => call.table === 'contact' && call.op === 'insert')
    expect(contactWrites).toHaveLength(1)
    expect(contactWrites[0].payload.email).toBe('buyer@customer-a.example')
    const linkWrites = fake.calls.filter((call) => call.table === 'contact_company' && call.op === 'upsert')
    expect(linkWrites).toHaveLength(1)
    expect(linkWrites[0].payload.company_id).toBe('customer-a')
    const links = fake.rows.get('core.contact_company')
    expect(links).toHaveLength(1)
    const [contact] = fake.rows.get('core.contact')
    expect(links[0].contact_id).toBe(contact.id)
  })

  it('does not rewrite a link that already exists', async () => {
    const fake = createFakeSupabase({
      tables: {
        'crm.email_message': [emailRow],
        'core.customer': [customer],
        'core.contact': [{ id: 'contact-1', full_name: 'Buyer', email: 'buyer@customer-a.example' }],
        'core.contact_company': [{ contact_id: 'contact-1', company_id: 'customer-a', relationship_type: 'buyer' }],
      },
    })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await main(['node', 'worker', 'contact-sync'], BASE_ENV, { supabaseClient: fake })
    } finally {
      logSpy.mockRestore()
    }
    expect(fake.calls.filter((call) => call.table === 'contact_company' && call.op === 'upsert')).toHaveLength(0)
  })
})

describe('contact sync links only a real customer domain (#99)', () => {
  async function linksFor(customers, sender) {
    const fake = createFakeSupabase({
      tables: {
        'crm.email_message': [{ id: 'email-1', subject: 'Hello', sender, recipients: '' }],
        'core.customer': customers.map((c) => ({ name: c.id, routing_aliases: null, customer_status: 'ACTIVE_CUSTOMER', ...c })),
      },
    })
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await main(['node', 'worker', 'contact-sync'], BASE_ENV, { supabaseClient: fake })
    return (fake.rows.get('core.contact_company') || []).map((link) => link.company_id)
  }

  it('does not link a contact whose domain is only contained in a customer domain or alias', async () => {
    const customers = [{ id: 'smart', domain: 'smart.example', routing_aliases: 'smart.onhost.example' }]
    expect(await linksFor(customers, 'someone@art.example')).toEqual([])
    expect(await linksFor(customers, 'someone@onhost.example')).toEqual([])
    expect(await linksFor(customers, 'someone@mail.smart.example')).toEqual(['smart'])
  })

  it('links a shared domain to its holder and leaves an ambiguous one alone', async () => {
    const banner = { id: 'banner', domain: null, routing_aliases: 'shared.example' }
    expect(await linksFor([banner, { id: 'parent', domain: 'shared.example' }], 'someone@shared.example')).toEqual(['parent'])
    expect(await linksFor([{ id: 'one', domain: 'shared.example' }, { id: 'two', domain: 'shared.example' }], 'someone@shared.example')).toEqual([])
  })
})

describe('contact sync leaves unchanged data alone (#123)', () => {
  const OLD = '2026-01-01T00:00:00Z'
  const NOW = '2026-12-25T07:10:00Z'
  const mail = (id, sender) => ({ id, subject: 'Hello', sender, recipients: '' })
  const customer = (id, domain) => ({ id, name: id, domain, routing_aliases: null, customer_status: 'ACTIVE_CUSTOMER' })
  const people = (count) => Array.from({ length: count }, (_, i) => `person${i}@customer.example`)
  const mailFrom = (addresses) => addresses.map((address, i) => mail(`e${String(i).padStart(3, '0')}`, address))

  // Behaves like crm.record_ingested_domain: adds 1 and stamps "last seen".
  function build(tables) {
    const fake = createFakeSupabase({
      tables: { 'crm.ingested_domain': [], 'core.contact': [], 'core.contact_company': [], ...tables },
      rpc: (_fn, params) => {
        const domains = fake.rows.get('crm.ingested_domain')
        const row = domains.find((entry) => entry.domain.toLowerCase() === params.p_domain)
        if (row) Object.assign(row, { email_count: row.email_count + 1, last_seen_at: NOW })
        else domains.push({ id: `domain-${domains.length + 1}`, domain: params.p_domain, email_count: 1, last_seen_at: NOW })
        return { data: null, error: null }
      },
    })
    return fake
  }

  async function sync(fake) {
    const before = fake.calls.length
    for (const method of ['log', 'warn', 'error']) vi.spyOn(console, method).mockImplementation(() => {})
    const error = await main(['node', 'worker', 'contact-sync'], BASE_ENV, { supabaseClient: fake })
      .then(() => null, (caught) => caught)
    const calls = fake.calls.slice(before)
    return { calls, error, writes: calls.filter((call) => call.op !== 'select') }
  }

  it('a second run writes nothing', async () => {
    const fake = build({
      'crm.email_message': [mail('e1', 'a@customer.example'), mail('e2', 'b@new.example'), mail('e3', 'c@new.example')],
      'core.customer': [customer('one', 'customer.example')],
    })
    expect((await sync(fake)).error).toBeNull()
    expect(fake.rows.get('crm.ingested_domain')).toMatchObject([{ domain: 'new.example', email_count: 2 }])
    expect(fake.rows.get('core.contact')).toHaveLength(1)
    const second = await sync(fake)
    expect(second.error).toBeNull()
    expect(second.calls.some((call) => call.table === 'email_message')).toBe(true)
    expect(second.writes).toEqual([])
  })

  it('moves "last seen" for new mail only', async () => {
    const fake = build({
      'crm.email_message': [mail('e1', 'a@quiet.example'), mail('e2', 'b@busy.example'), mail('e3', 'b@busy.example')],
      'crm.ingested_domain': [
        { id: 'd1', domain: 'Quiet.example', email_count: 1, last_seen_at: OLD },
        { id: 'd2', domain: 'busy.example', email_count: 1, last_seen_at: OLD },
      ],
    })
    await sync(fake)
    expect(fake.rows.get('crm.ingested_domain')).toMatchObject([
      { email_count: 1, last_seen_at: OLD },
      { email_count: 2, last_seen_at: NOW },
    ])
  })

  it('corrects a changed domain total', async () => {
    const fake = build({
      'crm.email_message': [mail('e1', 'a@fewer.example')],
      'crm.ingested_domain': [{ id: 'd1', domain: 'fewer.example', email_count: 5, last_seen_at: OLD }],
    })
    await sync(fake)
    // Fewer emails is not new mail, so "last seen" stays.
    expect(fake.rows.get('crm.ingested_domain')).toMatchObject([{ email_count: 1, last_seen_at: OLD }])
  })

  it('existing contacts are looked up in groups', async () => {
    const known = people(200)
    const fake = build({
      'crm.email_message': mailFrom(known),
      'core.customer': [customer('one', 'customer.example')],
      'core.contact': known.map((email, i) => ({ id: `c${i}`, email })),
      'core.contact_company': known.map((_, i) => ({ contact_id: `c${i}`, company_id: 'one', relationship_type: 'buyer' })),
    })
    const { calls, writes } = await sync(fake)
    const lookups = calls.filter((call) => ['contact', 'contact_company'].includes(call.table))
    expect(lookups.length).toBeGreaterThan(0)
    expect(lookups.length).toBeLessThanOrEqual(10)
    for (const { filters } of lookups) expect(filters.find(([kind]) => kind === 'in')[2].length).toBeLessThanOrEqual(100)
    expect(writes).toEqual([])
  })

  it('matches an existing contact regardless of case', async () => {
    const fake = build({
      'crm.email_message': [mail('e1', 'Jane@Customer.example')],
      'core.customer': [customer('one', 'customer.example')],
      'core.contact': [{ id: 'c1', email: 'JANE@customer.example' }],
      'core.contact_company': [{ contact_id: 'c1', company_id: 'one', relationship_type: 'buyer' }],
    })
    const { calls, writes } = await sync(fake)
    expect(writes).toEqual([])
    // Found by the group lookup, not by the second look before creating.
    expect(calls.filter((call) => call.table === 'contact')).toHaveLength(1)
  })

  it('does not duplicate a contact created after the group lookup', async () => {
    const fake = build({
      'crm.email_message': [mail('e1', 'jane@customer.example')],
      'core.customer': [customer('one', 'customer.example')],
    })
    const contacts = fake.rows.get('core.contact')
    const schema = fake.schema
    let queries = 0
    fake.schema = (name) => {
      const api = schema(name)
      return {
        ...api,
        from: (table) => {
          if (table === 'contact' && ++queries === 2) contacts.push({ id: 'late', email: 'jane@customer.example' })
          return api.from(table)
        },
      }
    }
    await sync(fake)
    expect(contacts).toHaveLength(1)
    expect(fake.rows.get('core.contact_company')).toMatchObject([{ contact_id: 'late', company_id: 'one' }])
  })

  it('one failed address does not stop the others', async () => {
    const fake = build({
      'crm.email_message': [mail('e1', 'a@customer.example'), mail('e2', 'b@customer.example'), mail('e3', 'c@new.example')],
      'core.customer': [customer('one', 'customer.example')],
    })
    fake.failNext('core', 'contact', 'refused', { op: 'insert' })
    const { error } = await sync(fake)
    expect(error?.message).toBe('contact-sync: 1 address syncs failed')
    expect(fake.rows.get('core.contact').map((row) => row.email)).toEqual(['b@customer.example'])
    expect(fake.rows.get('crm.ingested_domain')).toHaveLength(1)
  })

  it.each(['contact', 'contact_company'])('a failed group lookup of %s creates nothing for that group', async (table) => {
    const all = people(101)
    const fake = build({
      'crm.email_message': mailFrom(all),
      'core.customer': [customer('one', 'customer.example')],
      'core.contact': [{ id: 'c0', email: all[0] }],
    })
    fake.failNext('core', table, 'refused', { op: 'select' })
    const { error } = await sync(fake)
    expect(error?.message).toBe('contact-sync: 100 address syncs failed')
    expect(fake.rows.get('core.contact').map((row) => row.email)).toEqual([all[0], all[100]])
  })

  it('leaves an ambiguous domain alone', async () => {
    const fake = build({
      'crm.email_message': [mail('e1', 'a@shared.example')],
      'core.customer': [customer('one', 'shared.example'), customer('two', 'shared.example')],
    })
    const { writes, error } = await sync(fake)
    expect(error).toBeNull()
    expect(writes).toEqual([])
    const lines = ['log', 'warn', 'error'].flatMap((method) => vi.mocked(console[method]).mock.calls.flat())
    expect(lines.join('\n')).toContain('contact_sync_domain_ambiguous')
  })
})

describe('route results always carry a routing method (#69)', () => {
  it('an unrouted recheck result carries routing_method: null, clearing a stale skip label', async () => {
    // A classified domain (so the message is customer mail, not skipped) that
    // matches no customer: routing lands on UNROUTED with no method.
    const fake = createFakeSupabase({
      tables: {
        'crm.ingested_domain': [{ id: 'dom-1', domain: 'classified.example', status: 'ACTIVE_CUSTOMER' }],
      },
    })
    const ctx = createRuntime(BASE_ENV, { supabaseClient: fake })
    const route = await routeEmail(ctx, {
      subject: 'Spring line review',
      bodyText: '',
      addresses: ['buyer@classified.example'],
    })
    expect(route).toEqual({ routing_status: 'UNROUTED', routing_method: null })
  })

  it('a reroute recheck writes the null method onto a previously skipped row', async () => {
    const fake = createFakeSupabase({
      tables: {
        'crm.email_message': [{
          id: 'email-1',
          subject: 'Spring line review',
          body_preview: '',
          sender: 'buyer@classified.example',
          recipients: '',
          routing_status: 'SKIPPED',
          routing_method: 'NO_CUSTOMER_DOMAIN',
          company_id: null,
        }],
        'crm.ingested_domain': [{ id: 'dom-1', domain: 'classified.example', status: 'ACTIVE_CUSTOMER' }],
      },
    })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await main(['node', 'worker', 'reroute'], BASE_ENV, { supabaseClient: fake })
    } finally {
      logSpy.mockRestore()
    }
    const [row] = fake.rows.get('crm.email_message')
    // The stale 'no customer domain' label is gone.
    expect(row.routing_status).toBe('UNROUTED')
    expect(row.routing_method).toBeNull()
  })
})
