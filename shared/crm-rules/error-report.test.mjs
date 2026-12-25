// Issue #138: what a browser failure report may contain. Every name, address and
// secret here is invented.
import { describe, expect, it } from 'vitest'
import { cleanReport, redact } from './error-report.mjs'

describe('redact', () => {
  it.each([
    ['no access for jane.doe@shop.example today', 'no access for [email] today'],
    ['duplicate key violates "contact_email_key"', 'duplicate key violates [text]'],
    ["customer 'Macy's East' is missing", 'customer [text] is missing'],
    ['bad value “Acme Stores” here', 'bad value [text] here'],
    ['bad value ‘Acme Stores’ here', 'bad value [text] here'],
    ['bad value `Acme Stores` here', 'bad value [text] here'],
    ['bad value "Acme Stores never closed', 'bad value [text]'],
    ["bad value 'Acme Stores never closed", 'bad value [text]'],
    ['Key (name)=(Acme Stores) already exists', 'Key (name)=[text] already exists'],
    ['call +1 (212) 555-0100 now', 'call [number] now'],
    ['order 1234567 failed', 'order [number] failed'],
    ['row 6f1c2b1e-0d5b-4b7e-9a39-2f8f6f0f7a11 failed', 'row [id] failed'],
    ['token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl', 'token [id]'],
    ['password: hunter2 and Bearer abc.def', 'password: [secret] and Bearer [secret]'],
    ['https://crm.example/a.js?q=acme#x failed', 'https://crm.example/a.js failed'],
  ])('removes addresses and quoted values: %s', (input, expected) => {
    expect(redact(input)).toBe(expected)
    // The worker cleans what the website already cleaned.
    expect(redact(expected)).toBe(expected)
  })

  it('keeps ordinary error text readable', () => {
    const text = "Can't read properties of undefined. AI request failed: 500"
    expect(redact(text)).toBe(text)
  })

  it('is short and one line, even for a huge message', () => {
    const cleaned = redact('first\nsecond '.repeat(100_000))
    expect(cleaned.length).toBeLessThanOrEqual(200)
    expect(cleaned).not.toContain('\n')
  })
})

describe('cleanReport', () => {
  it('leaves a clean report unchanged', () => {
    const report = { area: 'ErrorBoundary:page', name: 'PostgrestError', code: '57014', message: 'canceling statement due to statement timeout', path: '/customers/:id', commit: '24c14785' }
    const cleaned = cleanReport(report)
    expect(cleaned).toEqual({ ...report })
    expect(cleanReport(cleaned)).toEqual(cleaned)
  })

  it('accepts anything in any field', () => {
    const empty = { area: 'unknown', name: 'Error', message: '[no message]', path: '', commit: null }
    for (const value of [undefined, null, 7, {}, [], true]) {
      expect(cleanReport({ area: value, name: value, code: value, message: value, path: value, commit: value })).toEqual(empty)
    }
  })

  it('stays quick on hostile text', () => {
    const started = performance.now()
    for (const part of ['@', '1 ', "'", '"', '=(', 'a', '-', 'http://']) {
      const value = part.repeat(8_000)
      cleanReport({ area: value, name: value, code: value, message: value, path: value, commit: value })
    }
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})
