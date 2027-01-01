import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRuntime } from './runtime.mjs'
import { main } from './crm-worker-supabase.mjs'
import { matchOpportunity } from './routing/match.mjs'
import { routeEmail } from './routing/route-email.mjs'
import { createFakeSupabase } from './lib/fake-supabase.mjs'

// #118: routing results, pinned before the per-message lookups (customer order
// patterns, contacts by address, department links, departments, programs) are
// replaced by cached tables matched in memory. The snapshot below was captured
// from the per-message code. A lookup change must leave it untouched: never run
// `vitest -u` on this file to make such a change pass.

const BASE_ENV = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'test-only-service-key',
}

const customer = (id, fields = {}) => ({
  id,
  name: `Zq${id}`,
  domain: `${id}.example`,
  routing_aliases: null,
  customer_status: 'ACTIVE_CUSTOMER',
  so_patterns: null,
  ...fields,
})
const program = (id, fields = {}) => ({
  id,
  name: null,
  stage: 'OPEN',
  company_id: null,
  department_id: null,
  sales_order_number: null,
  production_po_number: null,
  import_po_number: null,
  ...fields,
})
const contact = (id, email) => ({ id, email })
const link = (contactId, companyId, departmentId, scope = 'DEPARTMENT') => ({
  id: `link-${contactId}-${companyId}-${departmentId}-${scope}`,
  contact_id: contactId,
  company_id: companyId,
  crm_department_id: departmentId,
  scope,
})

const TABLES = {
  'core.customer': [
    customer('acme', { so_patterns: 'REF-(\\d{4})' }),
    customer('bolt', { name: 'Boltmart Superstore', routing_aliases: 'boltline' }),
    customer('former', { customer_status: 'INACTIVE', so_patterns: 'OLD-(\\d{4})' }),
  ],
  'crm.ingested_domain': [{ id: 'dom-1', domain: 'classified.example', status: 'ACTIVE_CUSTOMER' }],
  'crm.ignore_rule': [{ id: 'rule-1', pattern: 'newsletter', match_type: 'CONTAINS', rule_type: 'SUBJECT' }],
  'crm.department': [
    { id: 'acme-bath', company_id: 'acme' },
    { id: 'acme-toys', company_id: 'acme' },
    { id: 'bolt-home', company_id: 'bolt' },
  ],
  'core.contact': [
    contact('c-bath', 'Bath.Buyer@Acme.Example'),
    contact('c-bath-2', 'bath.assistant@acme.example'),
    contact('c-toys', 'toys@acme.example'),
    contact('c-both', 'both@acme.example'),
    contact('c-company', 'company@acme.example'),
    contact('c-no-dept', 'nodept@acme.example'),
    contact('c-foreign', 'foreign@acme.example'),
    contact('c-missing', 'missing@acme.example'),
    contact('c-shared', 'agent@agency.example'),
    contact('c-no-link', 'nolink@acme.example'),
    contact('c-no-email', null),
  ],
  'core.contact_company': [
    link('c-bath', 'acme', 'acme-bath'),
    link('c-bath-2', 'acme', 'acme-bath'),
    link('c-toys', 'acme', 'acme-toys'),
    link('c-both', 'acme', 'acme-bath'),
    link('c-both', 'acme', 'acme-toys'),
    link('c-company', 'acme', 'acme-bath', 'COMPANY'),
    link('c-no-dept', 'acme', null),
    link('c-foreign', 'acme', 'bolt-home'),
    link('c-missing', 'acme', 'acme-deleted'),
    link('c-shared', 'acme', 'acme-toys'),
    link('c-shared', 'bolt', 'bolt-home'),
    link('c-no-email', 'acme', 'acme-toys'),
  ],
  // Deliberately not stored in id order: the first sales-order match by id wins.
  'crm.opportunity': [
    program('p20-so-second', { company_id: 'acme', sales_order_number: '700700' }),
    program('p10-so-first', { company_id: 'acme', sales_order_number: '700700' }),
    program('p11-so-closed', { company_id: 'acme', sales_order_number: '711711', stage: 'CLOSED' }),
    program('p13-so-bolt', { company_id: 'bolt', sales_order_number: '713713' }),
    program('p30-po', { company_id: 'acme', department_id: 'acme-bath', production_po_number: '300300' }),
    program('p31-po-import', { company_id: 'acme', import_po_number: '310310' }),
    program('p32-po-both-columns', { company_id: 'acme', production_po_number: '320320', import_po_number: '320320' }),
    program('p33-po-closed', { company_id: 'acme', production_po_number: '330330', stage: 'CLOSED' }),
    program('p34-po-shipped', { company_id: 'acme', import_po_number: '340340', stage: 'SHIPPED' }),
    program('p35-po-twin', { company_id: 'acme', production_po_number: '350350' }),
    program('p36-po-twin', { company_id: 'acme', import_po_number: '350350' }),
    program('p37-po-cross', { company_id: 'acme', production_po_number: '370370' }),
    program('p38-po-cross', { company_id: 'bolt', production_po_number: '370370' }),
    program('p39-po-lower', { company_id: 'acme', production_po_number: 'd3939' }),
    program('p40-po-upper', { company_id: 'acme', production_po_number: 'D4040' }),
    program('p41-po-pattern', { company_id: 'acme', production_po_number: '4141' }),
    program('p42-po-former', { company_id: 'former', production_po_number: '4242' }),
    program('p43-po-no-company', { production_po_number: '430430' }),
    program('p44-foreign-dept', { company_id: 'acme', department_id: 'bolt-home', production_po_number: '440440' }),
    program('p45-dept-only', { department_id: 'bolt-home', production_po_number: '450450' }),
    program('p50-fuzzy', { company_id: 'acme', name: 'Velvet Pumpkin Lanterns' }),
    program('p51-fuzzy-tie', { company_id: 'acme', name: 'Copper Reindeer' }),
    program('p52-fuzzy-tie', { company_id: 'acme', name: 'Copper Reindeer' }),
    program('p53-fuzzy-closed', { company_id: 'acme', name: 'Marble Flamingo Coasters', stage: 'CLOSED' }),
    program('p54-fuzzy-bolt', { company_id: 'bolt', name: 'Walnut Penguin Shelf' }),
  ],
}

const BATH = 'bath.buyer@acme.example'
const PLAIN = 'someone@acme.example'
const WAITING = 'buyer@classified.example' // customer mail, customer not known yet

// Staff send every message, so its text may file it; who may is tested in
// route-email.sender.test.mjs.
const STAFF = 'staff@popcre.com'
// [case, subject, participants, body]
const MESSAGES = [
  ['department: one match', 'Case one', BATH],
  ['department: sender in mixed case', 'Case two', 'BATH.Buyer@ACME.example'],
  ['department: two contacts of the same one', 'Case three', `${BATH} bath.assistant@acme.example`],
  ['department: two contacts of different ones', 'Case four', `${BATH} toys@acme.example`],
  ['department: one contact linked to two', 'Case five', 'both@acme.example'],
  ['department: address only in the body', 'Case six', PLAIN, 'cc Bath.Buyer@acme.example'],
  ['department: company-level link is ignored', 'Case seven', 'company@acme.example'],
  ['department: link without a department', 'Case eight', 'nodept@acme.example'],
  ['department: contact without a link', 'Case nine', 'nolink@acme.example'],
  ['department: no such contact', 'Case ten', PLAIN],
  ['department: belongs to another customer', 'Case eleven', 'foreign@acme.example'],
  ['department: no longer exists', 'Case twelve', 'missing@acme.example'],
  ['department: shared contact, first customer', 'Case thirteen', `${PLAIN} agent@agency.example`],
  ['department: shared contact, second customer', 'Case fourteen', 'x@bolt.example agent@agency.example'],
  ['PO: none on file', 'Case PO-999999', PLAIN],
  ['PO: production number, program department wins', 'Case PO-300300', 'toys@acme.example'],
  ['PO: import number, contact department dropped', 'Case PO-310310', BATH],
  ['PO: same number in both columns of one program', 'Case PO-320320', PLAIN],
  ['PO: closed program', 'Case PO-330330', PLAIN],
  ['PO: shipped program', 'Case PO-340340', PLAIN],
  ['PO: two programs share it', 'Case PO-350350', PLAIN],
  ['PO: shared across customers, customer known', 'Case PO-370370', PLAIN],
  ['PO: shared across customers, customer unknown', 'Case again PO-370370', WAITING],
  ['PO: program of another customer', 'Case bolt PO-300300', 'x@bolt.example'],
  ['PO: customer unknown', 'Case plain PO-300300', WAITING],
  ['PO: program without a customer, customer unknown', 'Case PO-430430', WAITING],
  ['PO: program without a customer, customer known', 'Case known PO-430430', PLAIN],
  ['PO: program with only a department', 'Case PO-450450', WAITING],
  ['PO: program department of another customer', 'Case PO-440440', PLAIN],
  ['PO: stored in lower case', 'Case d3939', PLAIN],
  ['PO: written in lower case', 'Case d4040', PLAIN],
  ['PO: second number matches', 'Case PO-999999 then PO-310310', PLAIN],
  ['PO: customer order pattern', 'Case REF-4141', PLAIN],
  ['PO: pattern of a different customer', 'Case bolt REF-4141', 'x@bolt.example'],
  ['PO: pattern of an inactive customer by history', 'Orchard story OLD-4242', WAITING],
  ['sales order: first program by id', 'Case SO-700700', PLAIN],
  ['sales order: closed program', 'Case SO-711711', PLAIN],
  ['sales order: program of another customer', 'Case SO-713713', PLAIN],
  ['sales order: customer unknown', 'Case open SO-713713', WAITING],
  ['name: unique program', 'Velvet pumpkin lanterns', PLAIN],
  ['name: unique program with department', 'FW: Velvet pumpkin lanterns sample', BATH],
  ['name: two equal programs', 'Copper reindeer', PLAIN],
  ['name: closed program', 'Marble flamingo coasters', PLAIN],
  ['name: customer unknown', 'Walnut penguin shelf', WAITING],
  ['customer: subject alias', 'Boltline question', WAITING],
  ['customer: name in the subject', 'Boltmart superstore question', WAITING],
  ['customer: quoted thread', 'Case thread', 'x@gmail.com', 'From: x@bolt.example'],
  ['customer: waiting for a match', 'Case waiting', WAITING],
  ['skipped: unknown sender', 'Case cold PO-300300', 'stranger@unknown.example'],
  ['skipped: ignored subject', 'Monthly newsletter', BATH],
]

const HISTORY = {
  id: 'history',
  subject: 'Orchard story OLD-4242',
  sender: '',
  recipients: '',
  body_preview: '',
  company_id: 'former',
  department_id: null,
  opportunity_id: null,
  routing_status: 'ROUTED',
  routing_method: 'MANUAL',
}

const messageRow = ([, subject, recipients, body = ''], index) => ({
  id: `m${String(index).padStart(4, '0')}`,
  subject,
  sender: STAFF,
  recipients,
  body_preview: body,
  company_id: null,
  department_id: null,
  opportunity_id: null,
  routing_status: 'UNROUTED',
  routing_method: null,
})

function fakeWith(messages = []) {
  return createFakeSupabase({
    tables: { ...TABLES, 'crm.email_message': [HISTORY, ...messages.map(messageRow)] },
  })
}

// core.contact.email is `citext`: Postgres matches it in any case. The shared
// fake compares exactly, so give this one column the database's behaviour.
function withCitextEmail(fake) {
  const sameEmail = (value) => (fake.rows.get('core.contact') || [])
    .map((row) => row.email)
    .filter((email) => email && email.toLowerCase() === String(value).toLowerCase())
  return {
    schema(name) {
      const api = fake.schema(name)
      return {
        ...api,
        from(table) {
          const chain = api.from(table)
          if (name !== 'core' || table !== 'contact') return chain
          const matchIn = chain.in
          chain.in = (column, values) => matchIn(column, column === 'email' ? values.flatMap(sameEmail) : values)
          return chain
        },
      }
    },
  }
}

const show = (...fields) => fields.map((value) => value ?? '-').join(' ')
const showRoute = (route) => show(route.routing_status, route.routing_method, route.retailer, route.department, route.opportunity)

const runReroute = (fake, env = {}, overrides = {}) =>
  main(['node', 'worker', 'reroute'], { ...BASE_ENV, ...env }, { supabaseClient: withCitextEmail(fake), ...overrides })

const mail = (id, address) => ({
  id,
  subject: `Case ${id}`,
  body: { content: 'See REF-8181 and PO-818181' },
  from: { emailAddress: { address } },
})

async function importMail(fake, messages, overrides = {}) {
  const stateDir = mkdtempSync(join(tmpdir(), 'routing-lookups-'))
  const page = { value: messages, '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/delta' }
  try {
    await main(['node', 'worker', 'outlook-ingest'], {
      ...BASE_ENV,
      AZURE_TENANT_ID: 'tenant',
      AZURE_CLIENT_ID: 'client',
      AZURE_CLIENT_SECRET: 'test-only-secret',
      OUTLOOK_MAILBOXES: 'mailbox@popcre.com',
      OUTLOOK_QUARANTINE_FILE: join(stateDir, 'quarantine.json'),
    }, {
      supabaseClient: withCitextEmail(fake),
      fetch: async (url) => new Response(JSON.stringify(
        String(url).includes('/oauth2/') ? { access_token: 'test-only-token' } : page)),
      graphCursorStore: { load: async () => null, save: async () => 1 },
      ...overrides,
    })
  } finally {
    rmSync(stateDir, { recursive: true, force: true })
  }
}

// Requests per table, leaving out the messages themselves.
function lookupRequests(fake) {
  const counts = {}
  for (const call of fake.calls) {
    if (call.op !== 'select' || call.table === 'email_message') continue
    const key = `${call.schema}.${call.table}`
    counts[key] = (counts[key] || 0) + 1
  }
  return counts
}

async function storedRoutes(messages) {
  const fake = fakeWith(messages)
  await runReroute(fake)
  return fake.rows.get('crm.email_message').filter((row) => row.id !== HISTORY.id)
    .map((row) => show(row.routing_status, row.routing_method, row.company_id, row.department_id, row.opportunity_id))
}

const byName = (name) => {
  const found = MESSAGES.find((message) => message[0] === name)
  if (!found) throw new Error(`no fixture message: ${name}`)
  return found
}

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('routing lookups (#118)', () => {
  it('gives the same route as the per-message lookups', async () => {
    const ctx = createRuntime(BASE_ENV, { supabaseClient: withCitextEmail(fakeWith()) })
    const decided = []
    for (const [, subject, sender, bodyText = ''] of MESSAGES) {
      decided.push(showRoute(await routeEmail(ctx, { subject, bodyText, sender: STAFF, addresses: sender.toLowerCase().split(' '), allowAi: false })))
    }
    const stored = await storedRoutes(MESSAGES)

    // Columns: status, method, customer, department, program. "stored" is what
    // the reroute job leaves on the message after checking the program and
    // department, or the untouched row when the route is no improvement.
    const lines = MESSAGES.flatMap(([name], index) => [name, `  decided ${decided[index]}`, `  stored  ${stored[index]}`])
    expect(lines.join('\n')).toMatchInlineSnapshot(`
      "department: one match
        decided COMPANY_DEPT EMAIL_DOMAIN acme acme-bath -
        stored  COMPANY_DEPT EMAIL_DOMAIN acme acme-bath -
      department: sender in mixed case
        decided COMPANY_DEPT EMAIL_DOMAIN acme acme-bath -
        stored  COMPANY_DEPT EMAIL_DOMAIN acme acme-bath -
      department: two contacts of the same one
        decided COMPANY_DEPT EMAIL_DOMAIN acme acme-bath -
        stored  COMPANY_DEPT EMAIL_DOMAIN acme acme-bath -
      department: two contacts of different ones
        decided COMPANY_ONLY EMAIL_DOMAIN acme - -
        stored  COMPANY_ONLY EMAIL_DOMAIN acme - -
      department: one contact linked to two
        decided COMPANY_ONLY EMAIL_DOMAIN acme - -
        stored  COMPANY_ONLY EMAIL_DOMAIN acme - -
      department: address only in the body
        decided COMPANY_DEPT EMAIL_DOMAIN acme acme-bath -
        stored  COMPANY_DEPT EMAIL_DOMAIN acme acme-bath -
      department: company-level link is ignored
        decided COMPANY_ONLY EMAIL_DOMAIN acme - -
        stored  COMPANY_ONLY EMAIL_DOMAIN acme - -
      department: link without a department
        decided COMPANY_ONLY EMAIL_DOMAIN acme - -
        stored  COMPANY_ONLY EMAIL_DOMAIN acme - -
      department: contact without a link
        decided COMPANY_ONLY EMAIL_DOMAIN acme - -
        stored  COMPANY_ONLY EMAIL_DOMAIN acme - -
      department: no such contact
        decided COMPANY_ONLY EMAIL_DOMAIN acme - -
        stored  COMPANY_ONLY EMAIL_DOMAIN acme - -
      department: belongs to another customer
        decided COMPANY_DEPT EMAIL_DOMAIN acme bolt-home -
        stored  COMPANY_ONLY EMAIL_DOMAIN acme - -
      department: no longer exists
        decided COMPANY_DEPT EMAIL_DOMAIN acme acme-deleted -
        stored  COMPANY_ONLY EMAIL_DOMAIN acme - -
      department: shared contact, first customer
        decided COMPANY_DEPT EMAIL_DOMAIN acme acme-toys -
        stored  COMPANY_DEPT EMAIL_DOMAIN acme acme-toys -
      department: shared contact, second customer
        decided COMPANY_DEPT EMAIL_DOMAIN bolt bolt-home -
        stored  COMPANY_DEPT EMAIL_DOMAIN bolt bolt-home -
      PO: none on file
        decided COMPANY_ONLY EMAIL_DOMAIN acme - -
        stored  COMPANY_ONLY EMAIL_DOMAIN acme - -
      PO: production number, program department wins
        decided ROUTED PO_NUMBER acme acme-bath p30-po
        stored  ROUTED PO_NUMBER acme acme-bath p30-po
      PO: import number, contact department dropped
        decided ROUTED PO_NUMBER acme - p31-po-import
        stored  ROUTED PO_NUMBER acme - p31-po-import
      PO: same number in both columns of one program
        decided ROUTED PO_NUMBER acme - p32-po-both-columns
        stored  ROUTED PO_NUMBER acme - p32-po-both-columns
      PO: closed program
        decided ROUTED PO_NUMBER acme - p33-po-closed
        stored  ROUTED PO_NUMBER acme - p33-po-closed
      PO: shipped program
        decided ROUTED PO_NUMBER acme - p34-po-shipped
        stored  ROUTED PO_NUMBER acme - p34-po-shipped
      PO: two programs share it
        decided COMPANY_ONLY EMAIL_DOMAIN acme - -
        stored  COMPANY_ONLY EMAIL_DOMAIN acme - -
      PO: shared across customers, customer known
        decided ROUTED PO_NUMBER acme - p37-po-cross
        stored  ROUTED PO_NUMBER acme - p37-po-cross
      PO: shared across customers, customer unknown
        decided UNROUTED - - - -
        stored  UNROUTED - - - -
      PO: program of another customer
        decided COMPANY_ONLY EMAIL_DOMAIN bolt - -
        stored  COMPANY_ONLY EMAIL_DOMAIN bolt - -
      PO: customer unknown
        decided ROUTED PO_NUMBER acme acme-bath p30-po
        stored  ROUTED PO_NUMBER acme acme-bath p30-po
      PO: program without a customer, customer unknown
        decided ROUTED PO_NUMBER - - p43-po-no-company
        stored  ROUTED PO_NUMBER - - p43-po-no-company
      PO: program without a customer, customer known
        decided COMPANY_ONLY EMAIL_DOMAIN acme - -
        stored  COMPANY_ONLY EMAIL_DOMAIN acme - -
      PO: program with only a department
        decided ROUTED PO_NUMBER - bolt-home p45-dept-only
        stored  ROUTED PO_NUMBER bolt bolt-home p45-dept-only
      PO: program department of another customer
        decided ROUTED PO_NUMBER acme bolt-home p44-foreign-dept
        stored  ROUTED PO_NUMBER acme - p44-foreign-dept
      PO: stored in lower case
        decided COMPANY_ONLY EMAIL_DOMAIN acme - -
        stored  COMPANY_ONLY EMAIL_DOMAIN acme - -
      PO: written in lower case
        decided ROUTED PO_NUMBER acme - p40-po-upper
        stored  ROUTED PO_NUMBER acme - p40-po-upper
      PO: second number matches
        decided ROUTED PO_NUMBER acme - p31-po-import
        stored  ROUTED PO_NUMBER acme - p31-po-import
      PO: customer order pattern
        decided ROUTED PO_NUMBER acme - p41-po-pattern
        stored  ROUTED PO_NUMBER acme - p41-po-pattern
      PO: pattern of a different customer
        decided COMPANY_ONLY EMAIL_DOMAIN bolt - -
        stored  COMPANY_ONLY EMAIL_DOMAIN bolt - -
      PO: pattern of an inactive customer by history
        decided ROUTED PO_NUMBER former - p42-po-former
        stored  ROUTED PO_NUMBER former - p42-po-former
      sales order: first program by id
        decided ROUTED SALES_ORDER_NUMBER acme - p10-so-first
        stored  ROUTED SALES_ORDER_NUMBER acme - p10-so-first
      sales order: closed program
        decided COMPANY_ONLY EMAIL_DOMAIN acme - -
        stored  COMPANY_ONLY EMAIL_DOMAIN acme - -
      sales order: program of another customer
        decided COMPANY_ONLY EMAIL_DOMAIN acme - -
        stored  COMPANY_ONLY EMAIL_DOMAIN acme - -
      sales order: customer unknown
        decided ROUTED SALES_ORDER_NUMBER bolt - p13-so-bolt
        stored  ROUTED SALES_ORDER_NUMBER bolt - p13-so-bolt
      name: unique program
        decided ROUTED OPPORTUNITY_FUZZY acme - p50-fuzzy
        stored  ROUTED OPPORTUNITY_FUZZY acme - p50-fuzzy
      name: unique program with department
        decided ROUTED OPPORTUNITY_FUZZY_DEPARTMENT acme - p50-fuzzy
        stored  ROUTED OPPORTUNITY_FUZZY_DEPARTMENT acme - p50-fuzzy
      name: two equal programs
        decided COMPANY_ONLY EMAIL_DOMAIN acme - -
        stored  COMPANY_ONLY EMAIL_DOMAIN acme - -
      name: closed program
        decided COMPANY_ONLY EMAIL_DOMAIN acme - -
        stored  COMPANY_ONLY EMAIL_DOMAIN acme - -
      name: customer unknown
        decided ROUTED OPPORTUNITY_FUZZY bolt - p54-fuzzy-bolt
        stored  ROUTED OPPORTUNITY_FUZZY bolt - p54-fuzzy-bolt
      customer: subject alias
        decided COMPANY_ONLY SUBJECT_ALIAS bolt - -
        stored  COMPANY_ONLY SUBJECT_ALIAS bolt - -
      customer: name in the subject
        decided COMPANY_ONLY COMPANY_NAME_FUZZY bolt - -
        stored  COMPANY_ONLY COMPANY_NAME_FUZZY bolt - -
      customer: quoted thread
        decided COMPANY_ONLY THREAD_EMAIL_DOMAIN bolt - -
        stored  COMPANY_ONLY THREAD_EMAIL_DOMAIN bolt - -
      customer: waiting for a match
        decided UNROUTED - - - -
        stored  UNROUTED - - - -
      skipped: unknown sender
        decided SKIPPED NO_CUSTOMER_DOMAIN - - -
        stored  SKIPPED NO_CUSTOMER_DOMAIN - - -
      skipped: ignored subject
        decided SKIPPED AUTO_SKIP - - -
        stored  UNROUTED - - - -"
    `)
  })

  it('matches contact addresses regardless of case', async () => {
    expect(await storedRoutes([byName('department: sender in mixed case')]))
      .toEqual(['COMPANY_DEPT EMAIL_DOMAIN acme acme-bath -'])
  })

  it('matches a PO on a closed program', async () => {
    expect(await storedRoutes([byName('PO: closed program')]))
      .toEqual(['ROUTED PO_NUMBER acme - p33-po-closed'])
  })

  it('ignores a PO shared by two programs', async () => {
    expect(await storedRoutes([byName('PO: two programs share it')]))
      .toEqual(['COMPANY_ONLY EMAIL_DOMAIN acme - -'])
  })

  it('drops a department of another customer', async () => {
    expect(await storedRoutes([byName('department: belongs to another customer')]))
      .toEqual(['COMPANY_ONLY EMAIL_DOMAIN acme - -'])
  })

  it('keeps a manually filed message unchanged during recheck', async () => {
    // Both senders point to acme; a person filed the first message under bolt.
    const fake = fakeWith([byName('department: one match'), byName('department: two contacts of the same one')])
    const rows = fake.rows.get('crm.email_message').filter((row) => row.id !== HISTORY.id)
    Object.assign(rows[0], { routing_status: 'COMPANY_ONLY', routing_method: 'MANUAL', company_id: 'bolt' })
    Object.assign(rows[1], { routing_status: 'COMPANY_ONLY', routing_method: 'MANUAL', company_id: 'acme' })
    await runReroute(fake)
    expect(rows.map((row) => [row.company_id, row.department_id])).toEqual([
      ['bolt', null],
      ['acme', null],
    ])
  })

  it.each([
    ['core', 'customer'],
    ['core', 'contact'],
    ['core', 'contact_company'],
    ['crm', 'department'],
    ['crm', 'opportunity'],
  ])('does not route on a failed lookup load (%s.%s)', async (schema, table) => {
    // The first message needs every lookup, so whichever one fails is reached
    // before anything can be written.
    const fake = fakeWith([byName('department: one match'), byName('PO: closed program')])
    fake.failNext(schema, table, 'injected lookup failure')
    await expect(runReroute(fake)).rejects.toThrow('injected lookup failure')
    expect(fake.calls.filter((call) => call.op === 'update')).toEqual([])
  })

  it('finds the department and program of a customer picked by the AI fallback', async () => {
    const offered = []
    const fetchImpl = async (url, init) => {
      offered.push(Object.keys(JSON.parse(init.body).questions.retailer.criteria))
      return new Response(JSON.stringify({ answers: { retailer: { type: 'choice', choice: 'Zqacme', confidence: 0.99 } } }))
    }
    const ctx = createRuntime({ ...BASE_ENV, SCALEDOWN_API_KEY: 'test-only-scaledown-key' }, {
      supabaseClient: withCitextEmail(fakeWith()),
      fetch: fetchImpl,
    })
    const ask = async (subject, address) =>
      showRoute(await routeEmail(ctx, { subject, bodyText: '', sender: STAFF, addresses: [WAITING, address] }))
    expect(await ask('Case eins', 'x@gmail.com')).toBe('COMPANY_ONLY AI_ROUTER acme - -')
    expect(await ask('Case zwei', 'agent@agency.example')).toBe('COMPANY_DEPT AI_ROUTER acme acme-toys -')
    // Only the customer's own order pattern finds this PO.
    expect(await ask('Case REF-4141', 'x@gmail.com')).toBe('ROUTED AI_ROUTER acme - p41-po-pattern')
    // Active customers only, in name order.
    expect(offered).toEqual(Array(3).fill(['Boltmart Superstore', 'Zqacme', 'None of these retailers']))
  })

  it('records order numbers with the customer pattern on Outlook import', async () => {
    const fake = fakeWith()
    await importMail(fake, [mail('one', PLAIN), mail('two', 'x@bolt.example')])
    const created = fake.rows.get('crm.email_message').filter((row) => row.external_source === 'outlook')
    expect(created.map((row) => [row.company_id, row.detected_so_numbers, row.detected_po_numbers])).toEqual([
      ['acme', '8181', '818181, 8181'],
      ['bolt', '', '818181'],
    ])
  })

  it('does not import the same shared-domain message twice or replace a manual assignment', async () => {
    const shared = 'shared.example'
    const fake = fakeWith()
    fake.rows.set('core.customer', [
      customer('acme', { domain: shared }),
      customer('bolt', { routing_aliases: shared }),
    ])
    const message = { ...mail('one', 'buyer@shared.example'), body: { content: 'Samples' } }
    await importMail(fake, [message], { routingSharedDomains: [shared] })
    const [created] = fake.rows.get('crm.email_message').filter((row) => row.external_source === 'outlook')
    expect(created).toMatchObject({ company_id: null, routing_method: 'SHARED_DOMAIN_REVIEW' })
    Object.assign(created, { company_id: 'bolt', routing_method: 'MANUAL', routing_status: 'COMPANY_ONLY' })
    await importMail(fake, [message], { routingSharedDomains: [shared] })
    expect(fake.rows.get('crm.email_message').filter((row) => row.external_source === 'outlook')).toEqual([created])
    expect(created).toMatchObject({ company_id: 'bolt', routing_method: 'MANUAL', routing_status: 'COMPANY_ONLY' })
  })

  it('finds a contact past the first batch of contact ids', async () => {
    const extra = Array.from({ length: 250 }, (_, index) => `extra-${String(index).padStart(3, '0')}`)
    const fake = createFakeSupabase({
      tables: {
        ...TABLES,
        'core.contact': extra.map((id) => contact(id, `${id}@acme.example`)),
        'core.contact_company': extra.map((id) => link(id, 'acme', id === 'extra-249' ? 'acme-toys' : 'acme-bath')),
      },
    })
    const ctx = createRuntime(BASE_ENV, { supabaseClient: fake })
    const route = await routeEmail(ctx, { subject: 'Case late', bodyText: '', addresses: ['extra-249@acme.example'] })
    expect(showRoute(route)).toBe('COMPANY_DEPT EMAIL_DOMAIN acme acme-toys -')
    const batches = fake.calls.filter((call) => call.table === 'contact').map((call) => call.filters[0][2].length)
    expect(batches).toEqual([100, 100, 50])
  })

  it('treats a program without a stage as open', async () => {
    const fake = createFakeSupabase({
      tables: { 'crm.opportunity': [program('no-stage', { stage: null, sales_order_number: '606060', production_po_number: '616161' })] },
    })
    const ctx = createRuntime(BASE_ENV, { supabaseClient: fake })
    const match = (subject) => matchOpportunity(ctx, { retailer: null, department: null, subject, bodyText: '' })
    expect(await match('SO-606060')).toMatchObject({ method: 'SALES_ORDER_NUMBER', row: { id: 'no-stage' } })
    expect(await match('PO-616161')).toMatchObject({ method: 'PO_NUMBER', row: { id: 'no-stage' } })
  })

  it('request count does not grow with message count', async () => {
    // Twenty messages of every kind, then the same twenty ten times over.
    const twenty = MESSAGES.filter((_, index) => index % 5 === 0 || index % 5 === 2)
    expect(twenty).toHaveLength(20)
    const reroute = async (messages) => {
      const fake = fakeWith(messages)
      await runReroute(fake, { CRM_REROUTE_AI: 'true', SCALEDOWN_API_KEY: 'test-only-scaledown-key' }, {
        fetch: async () => new Response(JSON.stringify({ answers: {} })),
      })
      return lookupRequests(fake)
    }
    const few = await reroute(twenty)
    expect(Object.keys(few)).toEqual(expect.arrayContaining(
      ['core.customer', 'core.contact', 'core.contact_company', 'crm.department', 'crm.opportunity']))
    expect(await reroute(Array(10).fill(twenty).flat())).toEqual(few)

    const imported = async (count) => {
      const fake = fakeWith()
      await importMail(fake, Array.from({ length: count }, (_, index) => mail(`mail-${index}`, BATH)))
      expect(fake.rows.get('crm.email_message')).toHaveLength(count + 1)
      return lookupRequests(fake)
    }
    expect(await imported(200)).toEqual(await imported(20))
  })
})
