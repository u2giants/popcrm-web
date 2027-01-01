import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRuntime } from './runtime.mjs'
import { matchOpportunity } from './routing/match.mjs'
import { createFakeSupabase } from './lib/fake-supabase.mjs'
import {
  CUSTOM_SEARCH_BUDGET_MS,
  MAX_CUSTOM_PATTERNS,
  MAX_CUSTOM_PATTERN_LENGTH,
  extractOrderNumbers,
} from './lib/order-patterns.mjs'

const SLOW_PATTERN = '(\\w+)+!'
const LONG_BODY = 'abcdefghijklmnopqrstuvwxyz'.repeat(4)

let lines
beforeEach(() => {
  lines = []
  vi.spyOn(console, 'log').mockImplementation((line) => { lines.push(JSON.parse(line)) })
})
afterEach(() => { vi.restoreAllMocks() })

const program = (id, fields) => ({
  id, name: id, stage: 'OPEN', company_id: 'acme', department_id: null,
  sales_order_number: null, production_po_number: null, import_po_number: null, ...fields,
})

function useCustomer(so_patterns, programs) {
  return createRuntime(
    { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'test-only-service-key' },
    { supabaseClient: createFakeSupabase({ tables: {
      'core.customer': [{ id: 'acme', name: 'Acme', customer_status: 'ACTIVE_CUSTOMER', so_patterns }],
      'crm.opportunity': programs,
    } }) },
  )
}

describe('customer order-number patterns', () => {
  it('runaway pattern is stopped and skipped with a warning', () => {
    const result = extractOrderNumbers(`PO-123456 ${LONG_BODY}`, SLOW_PATTERN, 'acme')
    expect(result.poNumbers).toEqual(['123456'])
    expect(lines).toEqual([expect.objectContaining({ level: 'warn', event: 'order_pattern_timeout', customerId: 'acme', patternLine: 1 })])
    expect(JSON.stringify(lines)).not.toContain('w+')
  })

  it('invalid pattern is skipped with a warning', () => {
    expect(extractOrderNumbers('SO 55555 REF-7788', '([\nREF-(\\d{4})', 'acme').soNumbers).toEqual(['55555', '7788'])
    expect(lines).toEqual([expect.objectContaining({ level: 'warn', event: 'order_pattern_invalid', customerId: 'acme', patternLine: 1 })])
  })

  it('pattern count is capped', () => {
    const patterns = Array.from({ length: 500 }, (_, i) => `N${i}X`)
    const found = extractOrderNumbers(patterns.join(' '), patterns.join('\n'), 'acme').soNumbers
    expect(found).toContain('N0X')
    expect(found).not.toContain(`N${MAX_CUSTOM_PATTERNS}X`)
    expect(lines).toContainEqual(expect.objectContaining({ event: 'order_pattern_limit', customerId: 'acme', patternLine: MAX_CUSTOM_PATTERNS + 1 }))
  })

  it('pattern that is too long is skipped with a warning', () => {
    expect(extractOrderNumbers('AAAA', 'A?'.repeat(MAX_CUSTOM_PATTERN_LENGTH), 'acme').soNumbers).toEqual([])
    expect(lines).toEqual([expect.objectContaining({ event: 'order_pattern_too_long', patternLine: 1 })])
  })

  it('empty match does not loop forever', () => {
    expect(extractOrderNumbers('a 12 b', '\\d*', 'acme').soNumbers).toEqual(['12'])
    expect(lines).toEqual([])
  })

  it('unsafe order number never reaches the filter', async () => {
    const unsafe = '1,id.not.is.null'
    const ctx = useCustomer('ref=(\\S+)', [program('wrong', { production_po_number: unsafe.toUpperCase() })])
    expect(extractOrderNumbers(`ref=${unsafe} ref=AB-12`, 'ref=(\\S+)', 'acme').poNumbers).toEqual(['AB-12'])
    expect(await matchOpportunity(ctx, { retailer: 'acme', department: null, subject: `ref=${unsafe}`, bodyText: '' })).toBeNull()
    expect(lines).toContainEqual(expect.objectContaining({ event: 'order_pattern_value_rejected', customerId: 'acme', rejected: 1 }))
  })

  it('message total stays under its time budget', () => {
    const body = `${LONG_BODY} `.repeat(20_000)
    expect(body.length).toBeGreaterThan(2_000_000)
    const started = performance.now()
    extractOrderNumbers(body, Array(MAX_CUSTOM_PATTERNS).fill(SLOW_PATTERN).join('\n'), 'acme')
    // Without the budget, twenty slow patterns would take four seconds.
    expect(performance.now() - started).toBeLessThan(CUSTOM_SEARCH_BUDGET_MS + 1_500)
    expect(lines.map((line) => line.event)).toContain('order_pattern_budget_spent')
  })

  it('valid custom pattern still routes a message', async () => {
    const ctx = useCustomer('REF-(\\d{4})', [program('spring', { production_po_number: '7788' })])
    expect(await matchOpportunity(ctx, { retailer: 'acme', department: null, subject: 'About ref-7788', bodyText: '' }))
      .toMatchObject({ method: 'PO_NUMBER', row: { id: 'spring' } })
    expect(lines).toEqual([])
  })
})

describe('built-in order-number patterns', () => {
  it.each([
    ['Order 123456', ['123456']],
    ['order:123456', ['123456']],
    ['Order  #  123456', ['123456']],
    ['Order123456', ['123456']],
    ['Order :# 123456', []],
    ['Order 12345', []],
    ['SO-55555 and Sales Order: 66666', ['55555', '66666']],
  ])('reads %s', (text, expected) => {
    expect(extractOrderNumbers(text).soNumbers).toEqual(expected)
  })

  it('reads PO numbers without repeats, in upper case', () => {
    expect(extractOrderNumbers('PO#123456, Purchase Order 123456, d1234').poNumbers).toEqual(['123456', 'D1234'])
  })

  it('reads text with long gaps', () => {
    const gap = ' '.repeat(200_000)
    const started = performance.now()
    expect(extractOrderNumbers(`Order${gap}x Sales Order${gap}x Order${gap}123456`).soNumbers).toEqual(['123456'])
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})
