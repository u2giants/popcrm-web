import { describe, expect, it } from 'vitest'
import { customerDomainSet, effectiveCustomerStatus, isSelectableCustomer } from './customerStatus'
import type { Customer } from '@/lib/types'
import { domainOf as domainOfAddress, splitAliases } from '../../../shared/crm-rules/domains.mjs'

const active: Customer = {
  id: 'a1',
  name: 'Active Co',
  display_name: 'Active',
  status: 'active',
  domain: null,
  customer_status: 'ACTIVE_CUSTOMER',
  chain_type: null,
  routing_aliases: null,
}

describe('isSelectableCustomer', () => {
  it('isSelectableCustomer only allows active/potential hub status', () => {
    expect(isSelectableCustomer('active')).toBe(true)
    expect(isSelectableCustomer('potential')).toBe(true)
    expect(isSelectableCustomer('inactive')).toBe(false)
    expect(isSelectableCustomer('ACTIVE_CUSTOMER')).toBe(false)
  })
})

describe('effectiveCustomerStatus', () => {
  const base = { customer_status: null as string | null, status: null as string | null, is_potential: null as boolean | null }

  it('uses the CRM status when it is set', () => {
    expect(effectiveCustomerStatus({ ...base, customer_status: 'OTHER', status: 'active' })).toBe('OTHER')
  })

  it('never infers customer-ness from an active ERP account record', () => {
    // The 2026-07-15 ERP import marked vendors and licensors active too, so
    // hub-active alone must stay untriaged rather than claim to be a customer.
    expect(effectiveCustomerStatus({ ...base, status: 'active', is_potential: false })).toBe('UNASSIGNED')
  })

  it('reads a hub prospect as a potential customer', () => {
    expect(effectiveCustomerStatus({ ...base, status: 'potential', is_potential: true })).toBe('POTENTIAL_CUSTOMER')
  })

  it('leaves hub-inactive companies untriaged', () => {
    expect(effectiveCustomerStatus({ ...base, status: 'inactive', is_potential: false })).toBe('UNASSIGNED')
  })
})

describe('splitAliases matches the email worker (#55)', () => {
  // The worker's rule (shared/crm-rules/domains.mjs splitAliases): split on
  // comma / newline / semicolon, trim, drop blanks — nothing friendlier. Every
  // screen reads aliases through this so none can disagree with real routing.
  it.each([
    ['a.com, b.com;c.com\nd.com', ['a.com', 'b.com', 'c.com', 'd.com']],
    // A space is part of one alias, not a separator: routing never splits it.
    ['example.com example.net', ['example.com example.net']],
    ['  spaced.com  ', ['spaced.com']],
    ['a.com,, ; \n, b.com', ['a.com', 'b.com']],
    // A leading @ is not stripped: '@foo.com' owns nothing in real routing.
    ['@foo.com', ['@foo.com']],
    ['@foo.com, foo.com', ['@foo.com', 'foo.com']],
    // Case is preserved; comparisons lowercase, exactly as the worker does.
    ['Example.com', ['Example.com']],
    ['', []],
    [null, []],
    [undefined, []],
  ])('splitAliases(%j) -> %j', (input, expected) => {
    expect(splitAliases(input)).toEqual(expected)
  })
})

describe('customer domain helpers', () => {
  const exampleCustomer: Customer = {
    ...active,
    id: 'b1',
    name: 'Example Company',
    domain: 'Example.com',
    routing_aliases: 'example.org, example.net',
  }

  it('customerDomainSet collects aliases and primary domains, lowercased', () => {
    const set = customerDomainSet([exampleCustomer, active])
    expect([...set].sort()).toEqual(['example.com', 'example.net', 'example.org'])
  })

  it('domainOfAddress takes the part after the last @, ignoring case and blanks', () => {
    expect(domainOfAddress('reader@Example.com')).toBe('example.com')
    expect(domainOfAddress('no-domain')).toBe('')
    expect(domainOfAddress(null)).toBe('')
  })
})
