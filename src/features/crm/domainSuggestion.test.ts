import { describe, expect, it } from 'vitest'

import { domainOfEmail, normalizeDomainInput, rootDomain, suggestDomainFromEmails } from './domainSuggestion'

describe('domainOfEmail', () => {
  it('reads the domain and lowercases it', () => {
    expect(domainOfEmail('Sender.One@SHOP.Example')).toBe('shop.example')
  })

  it('rejects anything that is not an address', () => {
    expect(domainOfEmail('sender.one')).toBeNull()
    expect(domainOfEmail('sender.one@localhost')).toBeNull()
    expect(domainOfEmail(null)).toBeNull()
  })
})

describe('rootDomain', () => {
  it('collapses relay and campaign subdomains', () => {
    expect(rootDomain('mpsend.shop.example')).toBe('shop.example')
    expect(rootDomain('deals.store.example')).toBe('store.example')
  })

  it('keeps the registrable name on multi-part suffixes', () => {
    expect(rootDomain('mail.example.co.uk')).toBe('example.co.uk')
    expect(rootDomain('shop.example')).toBe('shop.example')
  })
})

describe('suggestDomainFromEmails', () => {
  it('picks the most common company domain', () => {
    expect(
      suggestDomainFromEmails([
        'sender.one@shop.example',
        'sender.two@shop.example',
        'consultant@example.org',
      ]),
    ).toBe('shop.example')
  })

  it('counts relay subdomains toward the company', () => {
    expect(suggestDomainFromEmails(['contact@shop.example', 'noreply@mpsend.shop.example'])).toBe('shop.example')
  })

  it('refuses to suggest on a single contact', () => {
    expect(suggestDomainFromEmails(['sender.one@shop.example'])).toBeNull()
  })

  it('ignores our own domain, consumer mailboxes, and ISP mailboxes', () => {
    expect(suggestDomainFromEmails(['staff@example.popcre.com', 'contact@gmail.com', 'contact@gmail.com'])).toBeNull()
    expect(suggestDomainFromEmails(['contact@comcast.net', 'other@comcast.net'])).toBeNull()
    expect(suggestDomainFromEmails(['staff@example.popcre.com', 'sender.one@shop.example', 'sender.two@shop.example'])).toBe('shop.example')
  })

  it('returns null when there is nothing usable', () => {
    expect(suggestDomainFromEmails([])).toBeNull()
    expect(suggestDomainFromEmails([null, undefined, ''])).toBeNull()
  })
})

describe('normalizeDomainInput', () => {
  it('strips scheme, www, path, and any pasted address', () => {
    expect(normalizeDomainInput(' https://www.Shop.Example/careers ')).toBe('shop.example')
    expect(normalizeDomainInput('sender.one@shop.example')).toBe('shop.example')
  })

  it('treats blank as a clear', () => {
    expect(normalizeDomainInput('   ')).toBe('')
  })
})
