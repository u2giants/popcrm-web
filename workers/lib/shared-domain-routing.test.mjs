import { describe, expect, it } from 'vitest'

import { resolveSharedDomainCustomer } from './shared-domain-routing.mjs'

const participant = 'buyer@shared.example'
const otherParticipant = 'other@outside.example'
const parent = 'parent-customer'
const banner = 'banner-customer'

function resolve(evidence = {}) {
  return resolveSharedDomainCustomer({
    sharedDomain: 'shared.example',
    candidateCustomerIds: [parent, banner],
    participantAddresses: [participant],
    participantMarkers: [
      { customerId: parent, markers: ['Harbor Home', 'Harbor Home Purchasing'] },
      { customerId: banner, markers: ['Harbor Home Outlet', 'Cove Buying', 'Cove Purchasing', 'Cove Buyer', "CC's Buying Office"] },
    ],
    ...evidence,
  })
}

describe('Customer evidence for shared-domain email', () => {
  it.each([
    ['Harbor Home Purchasing', parent],
    ['Harbor Home', parent],
    ['Harbor Home Outlet', banner],
    ['Cove Buying', banner],
    ['Cove, Purchasing', banner],
    ["C.C.'s Buying Office", banner],
    ['CC’s Buying Office', banner],
    ['CCS BUYING OFFICE', banner],
  ])('accepts the complete participant label %s', (name, customerId) => {
    expect(resolve({ displayNames: { [participant]: name } })).toBe(customerId)
  })

  it('leaves email unassigned when the domain is the only evidence', () => {
    expect(resolve()).toBeNull()
    expect(resolve({ candidateCustomerIds: [parent] })).toBeNull()
  })

  it('does not accept a partial word or a marker from someone outside the shared domain', () => {
    expect(resolve({ displayNames: { [participant]: 'Discovery Buyer' } })).toBeNull()
    expect(resolve({
      participantAddresses: [participant, otherParticipant],
      displayNames: { [otherParticipant]: 'Cove Buyer' },
    })).toBeNull()
    expect(resolve({ displayNames: { 'quoted@shared.example': 'Cove Buyer' } })).toBeNull()
  })

  it.each(['Cove', 'Morgan Cove', 'Morgan Cove Buyer', 'Cove Morgan', "C.C.'s"])(
    'does not route using a surname or abbreviation in %s', (name) => {
      expect(resolve({
        displayNames: { [participant]: name },
        participantMarkers: [{ customerId: banner, markers: ['Cove', 'Cove Buyer', "CC's", "CC's Buying Office"] }],
      })).toBeNull()
    },
  )

  it('accepts an independently verified Buyer relationship or an exact Program reference', () => {
    expect(resolve({ verifiedBuyerCompanies: new Map([[participant, new Set([banner])]]) })).toBe(banner)
    expect(resolve({ exactProgramCustomerIds: [parent] })).toBe(parent)
    expect(resolve({
      displayNames: { [participant]: 'Cove Buyer' },
      verifiedBuyerCompanies: new Map([[participant, new Set([banner])]]),
      exactProgramCustomerIds: [banner],
    })).toBe(banner)
  })

  it('leaves email unassigned when credible sources disagree', () => {
    expect(resolve({
      displayNames: { [participant]: 'Shared Purchasing' },
      participantMarkers: [
        { customerId: parent, markers: ['Shared Purchasing'] },
        { customerId: banner, markers: ['Shared Purchasing'] },
      ],
    })).toBeNull()
    expect(resolve({ displayNames: { [participant]: 'Harbor Home and Cove' } })).toBeNull()
    expect(resolve({
      displayNames: { [participant]: 'Cove Buyer' },
      exactProgramCustomerIds: [parent],
    })).toBeNull()
    expect(resolve({ verifiedBuyerCompanies: new Map([[participant, new Set([parent, banner])]]) })).toBeNull()
    expect(resolve({ exactProgramCustomerIds: [parent, banner] })).toBeNull()
  })

  it('does not assign email to an ineligible or unrelated Customer', () => {
    expect(resolve({
      candidateCustomerIds: [parent],
      displayNames: { [participant]: 'Cove Buyer' },
    })).toBeNull()
    expect(resolve({ exactProgramCustomerIds: ['unrelated'] })).toBeNull()
    expect(resolve({
      displayNames: { [participant]: 'Cove Buyer' },
      exactProgramCustomerIds: ['unrelated'],
    })).toBeNull()
  })
})
