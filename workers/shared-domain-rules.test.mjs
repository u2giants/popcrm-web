import { describe, expect, it } from 'vitest'

import { applyIgnoreRules } from './jobs/ignore-rules.mjs'
import { createRuntime } from './runtime.mjs'
import { main } from './crm-worker-supabase.mjs'
import { routeEmail } from './routing/route-email.mjs'
import { createFakeSupabase } from './lib/fake-supabase.mjs'

const BASE_ENV = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'test-only-service-key',
}
const DOMAIN = 'shared.example'
const SENDER = 'buyer@shared.example'
const PARENT = { id: 'parent', name: 'Harbor House', domain: DOMAIN, customer_status: 'ACTIVE_CUSTOMER' }
const BANNER = { id: 'banner', name: 'C.C.’s Buying Office', routing_aliases: DOMAIN, customer_status: 'POTENTIAL_CUSTOMER' }
const DEPARTMENT = { id: 'banner-dept', company_id: BANNER.id }
const BUYER_LINK = {
  id: 'link', contact_id: 'buyer', company_id: BANNER.id,
  scope: 'DEPARTMENT', crm_department_id: DEPARTMENT.id, relationship_type: 'buyer',
}
const REVIEW = { routing_status: 'UNROUTED', routing_method: 'SHARED_DOMAIN_REVIEW' }

function fakeTables(tables = {}) {
  return createFakeSupabase({ tables: {
    'core.customer': [PARENT, BANNER],
    'core.contact': [{ id: 'buyer', email: SENDER }],
    'crm.department': [DEPARTMENT],
    ...tables,
  } })
}

function route(message = {}, tables = {}) {
  const ctx = createRuntime(BASE_ENV, { supabaseClient: fakeTables(tables), routingSharedDomains: [DOMAIN] })
  return routeEmail(ctx, { subject: 'Samples', bodyText: '', sender: SENDER, addresses: [SENDER], allowAi: false, ...message })
}

const program = (id, companyId, number, other = {}) => ({
  id, name: 'Summer Collection Program', company_id: companyId, production_po_number: number,
  stage: 'OPEN', department_id: null, ...other,
})

describe('shared-domain email routing', () => {
  it('keeps domain-only email and a surname in Needs company', async () => {
    expect(await route()).toEqual(REVIEW)
    expect(await route({ displayNames: { [SENDER]: 'Morgan House' } })).toEqual(REVIEW)
    expect(await route({}, { 'core.customer': [PARENT] })).toEqual(REVIEW)
  })

  it('routes specific participant labels to either eligible Customer', async () => {
    expect(await route({ displayNames: { [SENDER]: 'CCS Buying Office' } })).toMatchObject({ retailer: BANNER.id })
    expect(await route({ displayNames: { [SENDER]: 'Harbor House' } })).toMatchObject({ retailer: PARENT.id })
    const subdomainAddress = 'buyer@mail.shared.example'
    expect(await route({
      addresses: [subdomainAddress], displayNames: { [subdomainAddress]: 'Harbor House' },
    })).toMatchObject({ retailer: PARENT.id })
  })

  it('uses a verified department Buyer link and ignores a domain-derived or inconsistent link', async () => {
    expect(await route({}, { 'core.contact_company': [BUYER_LINK] })).toMatchObject({
      retailer: BANNER.id, department: DEPARTMENT.id, routing_status: 'COMPANY_DEPT',
    })
    expect(await route({}, { 'core.contact_company': [{
      ...BUYER_LINK, company_id: PARENT.id, scope: 'COMPANY_WIDE', crm_department_id: null, contact_type: 'OTHER',
    }] })).toEqual(REVIEW)
    expect(await route({}, { 'core.contact_company': [{ ...BUYER_LINK, company_id: PARENT.id }] })).toEqual(REVIEW)
  })

  it('uses an exact Program reference and leaves contradictory evidence unassigned', async () => {
    const tables = { 'crm.opportunity': [program('banner-program', BANNER.id, '123456')] }
    const message = { subject: 'PO-123456 sample approval' }
    expect(await route(message, tables)).toMatchObject({
      retailer: BANNER.id, opportunity: 'banner-program', routing_status: 'ROUTED',
    })
    expect(await route({ ...message, displayNames: { [SENDER]: 'Harbor House' } }, tables)).toEqual(REVIEW)
    expect(await route(message, { 'crm.opportunity': [
      ...tables['crm.opportunity'], program('other-program', PARENT.id, '123456'),
    ] })).toEqual(REVIEW)
    expect(await route({ subject: 'PO-123456 and PO-654321' }, { 'crm.opportunity': [
      ...tables['crm.opportunity'], program('second-banner-program', BANNER.id, '654321'),
    ] })).toEqual({ retailer: BANNER.id, routing_status: 'COMPANY_ONLY', routing_method: 'SHARED_DOMAIN_EVIDENCE' })
  })

  it('ignores an archived Program as evidence', async () => {
    const removed = program('removed', BANNER.id, '123456', { status: 'archived' })
    expect(await route({ subject: 'PO-123456' }, { 'crm.opportunity': [removed] })).toEqual(REVIEW)
    expect(await route({ subject: 'PO-123456' }, { 'crm.opportunity': [removed, program('live', BANNER.id, '123456')] }))
      .toMatchObject({ opportunity: 'live', routing_status: 'ROUTED' })
  })

  it('checks conflicting Sales order references without taking the first match', async () => {
    const reference = '123456'
    expect(await route({ subject: 'SO-123456' }, { 'crm.opportunity': [
      program('one', PARENT.id, null, { sales_order_number: reference }),
      program('two', BANNER.id, null, { sales_order_number: reference }),
    ] })).toEqual(REVIEW)
  })

  it('blocks subject, quoted participant, and fuzzy Program fallbacks in shared-domain review', async () => {
    const subject = 'Summer Collection Program'
    const tables = {
      'core.customer': [PARENT, { ...BANNER, routing_aliases: DOMAIN + ',Summer Collection Program' }],
      'crm.email_message': [{ id: 'prior', subject, company_id: BANNER.id, routing_status: 'COMPANY_ONLY' }],
      'crm.opportunity': [program('banner-program', BANNER.id, null)],
      'core.contact_company': [BUYER_LINK],
    }
    expect(await route({ subject, addresses: ['person@external.example'], bodyText: 'From: buyer@shared.example' }, tables)).toEqual({
      routing_status: 'SKIPPED', routing_method: 'NO_CUSTOMER_DOMAIN',
    })
    expect(await route({ subject }, { ...tables, 'core.contact_company': [] })).toEqual(REVIEW)
    expect(await route({ subject }, tables)).toMatchObject({ retailer: BANNER.id, routing_status: 'COMPANY_DEPT' })
  })

  it('does not reroute historical shared-domain messages or manually saved messages', async () => {
    const rows = [
      { id: 'old-address', subject: 'PO-123456', sender: SENDER, company_id: PARENT.id, routing_status: 'COMPANY_ONLY', routing_method: 'EMAIL_DOMAIN' },
      { id: 'old-preview', subject: 'PO-123456', sender: 'person@external.example', body_preview: SENDER, company_id: PARENT.id, routing_status: 'COMPANY_ONLY', routing_method: 'THREAD_EMAIL_DOMAIN' },
      { id: 'old-missing-address', subject: 'PO-123456', company_id: PARENT.id, routing_status: 'COMPANY_ONLY', routing_method: 'EMAIL_DOMAIN' },
      { id: 'review', subject: 'PO-123456', company_id: null, routing_status: 'UNROUTED', routing_method: 'SHARED_DOMAIN_REVIEW' },
      { id: 'manual', subject: 'PO-123456', company_id: null, routing_status: 'UNROUTED', routing_method: 'MANUAL' },
    ]
    const fake = fakeTables({
      'crm.email_message': rows,
      'crm.opportunity': [program('banner-program', BANNER.id, '123456')],
    })
    await main(['node', 'worker', 'reroute'], BASE_ENV, { supabaseClient: fake, routingSharedDomains: [DOMAIN] })
    expect(fake.rows.get('crm.email_message')).toEqual(rows)
  })

  it('preserves manually cleared and shared-domain review rows during the ignore sweep', async () => {
    const rows = [
      { id: 'manual', subject: 'Digest', routing_status: 'UNROUTED', routing_method: 'MANUAL' },
      { id: 'review', subject: 'Digest', routing_status: 'UNROUTED', routing_method: 'SHARED_DOMAIN_REVIEW' },
      { id: 'ordinary', subject: 'Digest', routing_status: 'UNROUTED', routing_method: null },
    ]
    const fake = fakeTables({
      'crm.email_message': rows,
      'crm.ignore_rule': [{ id: 'ignore', rule_type: 'SUBJECT', pattern: 'Digest', match_type: 'EXACT' }],
    })
    const ctx = createRuntime(BASE_ENV, { supabaseClient: fake, routingSharedDomains: [DOMAIN] })
    await applyIgnoreRules(ctx)
    expect(fake.rows.get('crm.email_message')).toEqual([
      rows[0], rows[1], { ...rows[2], routing_status: 'SKIPPED', routing_method: 'AUTO_SKIP' },
    ])
  })
})
