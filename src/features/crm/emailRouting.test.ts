import { describe, expect, it } from 'vitest'
import { manualRouteChange, methodLabel, routeFields, statusForRoute } from './emailRouting'

const filed = { company: 'c1', department: 'd1', program: 'p1', status: 'ROUTED' }
const maps = { retailerById: new Map(), departmentById: new Map(), opportunityById: new Map() }

describe('a person’s routing change (issue #100)', () => {
  it('derives the status from the deepest level', () => {
    expect(statusForRoute(null, null, null)).toBe('UNROUTED')
    expect(statusForRoute('c1', null, null)).toBe('COMPANY_ONLY')
    expect(statusForRoute('c1', 'd1', null)).toBe('COMPANY_DEPT')
    expect(statusForRoute('c1', 'd1', 'p1')).toBe('ROUTED')
  })

  it('a program alone is ROUTED', () => {
    expect(statusForRoute(null, null, 'p1')).toBe('ROUTED')
  })

  it('changing the customer clears the levels below and marks it manual', () => {
    expect(manualRouteChange(filed, { company: 'c2' })).toEqual({
      company: 'c2', department: null, program: null, routing_status: 'COMPANY_ONLY', routing_method: 'MANUAL',
    })
  })

  it('changing the department clears only the program', () => {
    expect(manualRouteChange(filed, { department: 'd2' })).toEqual({
      company: 'c1', department: 'd2', program: null, routing_status: 'COMPANY_DEPT', routing_method: 'MANUAL',
    })
  })

  it('keeps lower levels chosen together with a new customer', () => {
    expect(manualRouteChange(filed, { company: 'c2', department: 'd2', program: 'p2' })).toEqual({
      company: 'c2', department: 'd2', program: 'p2', routing_status: 'ROUTED', routing_method: 'MANUAL',
    })
  })

  it('clearing the customer clears everything below', () => {
    expect(manualRouteChange(filed, { company: '' })).toEqual({
      company: null, department: null, program: null, routing_status: 'UNROUTED', routing_method: 'MANUAL',
    })
  })

  it('returns null when unchanged', () => {
    expect(manualRouteChange(filed, {})).toBeNull()
    expect(manualRouteChange(filed, { ...filed })).toBeNull()
  })

  it('keeps an untouched archived link', () => {
    const current = { company: 'c1', department: null, program: 'archived', status: 'COMPANY_ONLY' }
    const change = manualRouteChange(current, { company: 'c1', department: 'd1', program: 'archived' })
    expect(change).toMatchObject({ program: 'archived', routing_status: 'ROUTED' })
    // Not in the program list is not the same as cleared.
    expect(routeFields(change!, maps).opportunity).toBe('archived')
  })

  it('keeps an explicit skip', () => {
    const change = manualRouteChange(filed, { ...filed, status: 'SKIPPED' })
    expect(change).toEqual({ routing_status: 'SKIPPED' })
    expect(routeFields(change!, maps)).toEqual({ routing_status: 'SKIPPED' })
  })

  it('levels win over a stale status', () => {
    const skipped = { company: null, department: null, program: null, status: 'SKIPPED' }
    expect(manualRouteChange(skipped, { company: 'c1', status: 'SKIPPED' })).toMatchObject({
      company: 'c1', routing_status: 'COMPANY_ONLY', routing_method: 'MANUAL',
    })
  })

  it('names every method the same way on both screens', () => {
    expect(methodLabel('AI_ROUTER')).toBe('AI classify')
    expect(methodLabel('MANUAL')).toBe('Manual')
    expect(methodLabel('EMAIL_DOMAIN')).toBe('Email Domain')
  })
})
