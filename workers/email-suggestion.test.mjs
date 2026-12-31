import { describe, expect, it } from 'vitest'
import { isStaffSender, senderTrust, suggestionChange, suggestionColumns } from './lib/email-suggestion.mjs'

const internalDomain = 'popcre.com'

describe('sender trust', () => {
  it('staff is exactly the internal domain', () => {
    expect(isStaffSender(' Sales@POPCRE.com ', internalDomain)).toBe(true)
    for (const sender of ['x@popcre.com.other.example', 'x@notpopcre.com', 'x@mail.popcre.com', '@popcre.com', 'x@other.example@popcre.com', 'popcre.com', '', null, undefined]) {
      expect(isStaffSender(sender, internalDomain)).toBe(false)
    }
  })

  it('a known sender is trusted for its own customers only', () => {
    const trusts = senderTrust({ sender: 'buyer@a.example', internalDomain, customerIds: ['a'] })
    expect([trusts('a'), trusts('b'), trusts(null)]).toEqual([true, false, false])
  })

  it('staff is trusted for any customer and for none', () => {
    const trusts = senderTrust({ sender: 'x@popcre.com', internalDomain })
    expect([trusts('b'), trusts(null)]).toEqual([true, true])
  })

  it('a missing sender is trusted for nothing', () => {
    const trusts = senderTrust({ sender: '', internalDomain, customerIds: ['a'] })
    expect([trusts('a'), trusts(null)]).toEqual([false, false])
  })
})

describe('stored suggestions', () => {
  const customer = { method: 'THREAD_EMAIL_DOMAIN', retailer: 'b', opportunity: null }
  const program = { method: 'PO_NUMBER', retailer: 'b', opportunity: 'p' }
  const row = { routing_method: null, company_id: null }

  it('stores a program without its customer', () => {
    expect(suggestionColumns(program)).toEqual({
      suggested_company_id: null, suggested_opportunity_id: 'p', suggestion_method: 'PO_NUMBER', suggestion_state: 'PENDING',
    })
    expect(suggestionChange(row, customer)).toEqual({
      suggested_company_id: 'b', suggested_opportunity_id: null, suggestion_method: 'THREAD_EMAIL_DOMAIN', suggestion_state: 'PENDING',
    })
  })

  it.each(['PENDING', 'REJECTED'])('writes nothing for the same target already %s, but offers another', (suggestion_state) => {
    const stored = { ...row, ...suggestionColumns(customer), suggestion_state }
    expect(suggestionChange(stored, { ...customer, method: 'SUBJECT_ALIAS' })).toBeNull()
    expect(suggestionChange(stored, program)).toMatchObject({ suggested_opportunity_id: 'p', suggestion_state: 'PENDING' })
  })

  it('leaves manual mail alone, and offers no customer once one is filed', () => {
    expect(suggestionChange({ ...row, routing_method: 'MANUAL' }, program)).toBeNull()
    expect(suggestionChange({ ...row, company_id: 'a' }, customer)).toBeNull()
    expect(suggestionChange(row, customer, 'a')).toBeNull()
    expect(suggestionChange({ ...row, company_id: 'a' }, program)).not.toBeNull()
    expect(suggestionChange(row, undefined)).toBeNull()
  })
})
