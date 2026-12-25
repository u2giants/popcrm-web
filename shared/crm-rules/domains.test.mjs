import { describe, expect, it } from 'vitest'
import {
  CONTACT_SYNC_NOISE_DOMAINS,
  PERSONAL_EMAIL_DOMAINS,
  ROUTING_NOISE_DOMAINS,
  customerOwnsDomain,
  domainMatches,
  domainOf,
  normalizeSubject,
  registrableDomain,
  splitAliases,
} from './domains.mjs'

describe('domainMatches', () => {
  it('accepts the same domain, ignoring case', () => {
    expect(domainMatches('Acme.com', 'ACME.COM')).toBe(true)
  })

  it('accepts a subdomain', () => {
    expect(domainMatches('mail.acme.com', 'acme.com')).toBe(true)
  })

  it('rejects a suffix without a dot boundary', () => {
    expect(domainMatches('art.example', 'smart.example')).toBe(false)
    expect(domainMatches('smart.example', 'art.example')).toBe(false)
  })

  it('rejects a parent of an alias', () => {
    const customer = { domain: 'acme.example', routing_aliases: 'acme.onhost.example' }
    expect(customerOwnsDomain(customer, 'host.example')).toBe(false)
    expect(customerOwnsDomain(customer, 'onhost.example')).toBe(false)
  })

  it('rejects another tenant of the same hosted-mail service', () => {
    const customer = { domain: 'acme.example', routing_aliases: 'acme.onmicrosoft.com' }
    expect(customerOwnsDomain(customer, 'acme.onmicrosoft.com')).toBe(true)
    expect(customerOwnsDomain(customer, 'other.onmicrosoft.com')).toBe(false)
    expect(customerOwnsDomain(customer, 'microsoft.com')).toBe(false)
  })

  it('rejects a customer name used as a prefix', () => {
    expect(domainMatches('acme.com.evil.net', 'acme.com')).toBe(false)
  })

  it('never lets a shared suffix own the domains beneath it', () => {
    expect(domainMatches('mail.acme.co.uk', 'co.uk')).toBe(false)
    expect(domainMatches('other.onmicrosoft.com', 'onmicrosoft.com')).toBe(false)
  })

  it('never matches a blank on either side', () => {
    for (const blank of ['', null, undefined, ' ']) {
      expect(domainMatches(blank, 'acme.com')).toBe(false)
      expect(domainMatches('acme.com', blank)).toBe(false)
    }
  })
})

describe('registrableDomain', () => {
  it('keeps two-part suffixes', () => {
    expect(registrableDomain('mail.acme.co.uk')).toBe('acme.co.uk')
    expect(registrableDomain('acme.co.uk')).toBe('acme.co.uk')
    expect(registrableDomain('mail.acme.com')).toBe('acme.com')
    expect(registrableDomain('acme.com')).toBe('acme.com')
  })
})

describe('domainOf', () => {
  it('normalizes malformed addresses', () => {
    expect(domainOf('')).toBe('')
    expect(domainOf(null)).toBe('')
    expect(domainOf(undefined)).toBe('')
    expect(domainOf('no-at-sign')).toBe('')
    expect(domainOf('buyer@')).toBe('')
    expect(domainOf('a@b@Acme.com')).toBe('acme.com')
    expect(domainOf(' Buyer@ACME.Com ')).toBe('acme.com')
  })
})

describe('customerOwnsDomain', () => {
  it('matches the own domain and every domain alias', () => {
    const customer = { domain: 'Acme.com', routing_aliases: 'acme-stores.com; ACME\nacme.net' }
    for (const domain of ['acme.com', 'mail.acme-stores.com', 'acme.net']) {
      expect(customerOwnsDomain(customer, domain)).toBe(true)
    }
  })

  it('ignores subject-only aliases', () => {
    const customer = { domain: null, routing_aliases: 'ACME, acme.com benton.com, @foo.com' }
    for (const domain of ['acme', 'acme.com', 'mail.acme', 'benton.com', 'foo.com']) {
      expect(customerOwnsDomain(customer, domain)).toBe(false)
    }
  })

  it('normalizes a stored URL', () => {
    for (const stored of ['https://acme.com', 'http://www.acme.com/about?x=1', '*.acme.com']) {
      expect(customerOwnsDomain({ domain: stored }, 'mail.acme.com')).toBe(true)
      expect(customerOwnsDomain({ routing_aliases: stored }, 'acme.com')).toBe(true)
    }
  })

  it('never throws on a customer with nothing stored', () => {
    expect(customerOwnsDomain(null, 'acme.com')).toBe(false)
    expect(customerOwnsDomain({}, 'acme.com')).toBe(false)
  })
})

describe('text helpers', () => {
  it('splits aliases on comma, newline and semicolon only', () => {
    expect(splitAliases(' A.com, b.com;c d\n,')).toEqual(['A.com', 'b.com', 'c d'])
    expect(splitAliases(null)).toEqual([])
  })

  it('strips every reply and forward prefix', () => {
    expect(normalizeSubject(' RE: Fwd: 回复: FW: Spring line review ')).toBe('Spring line review')
    expect(normalizeSubject('Re: Fwd:')).toBe('')
    expect(normalizeSubject(null)).toBe('')
  })
})

describe('mailbox lists', () => {
  it('stay separate by purpose', () => {
    // Routing still tries me.com; contact sync does not. A work tool is not a personal mailbox.
    expect(ROUTING_NOISE_DOMAINS.has('me.com')).toBe(false)
    expect(CONTACT_SYNC_NOISE_DOMAINS.has('me.com')).toBe(true)
    expect(PERSONAL_EMAIL_DOMAINS.has('clickup.com')).toBe(false)
  })
})
