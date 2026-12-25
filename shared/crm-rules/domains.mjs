// The one home for rules the website and the background jobs must agree on:
// which web domains belong to a customer, how routing aliases are split, which
// mailboxes are personal, and how reply prefixes are stripped.
//
// Plain JavaScript with no imports, because host Node runs it without a build.
// Types for the website live beside it in domains.d.mts.
//
// Governing business rule (Albert Hazan, 2026-10-27): an email domain belongs to
// a customer when it equals that customer's domain or is a subdomain of it.
// https://github.com/popcre/shared-db/blob/main/docs/business-rules/customers-contacts-and-organizations.md#customer-lifecycle

export const INTERNAL_DOMAIN = 'popcre.com'

// Consumer and ISP mailboxes: they say nothing about which company a contact
// works for, so they never support a suggested customer domain.
export const PERSONAL_EMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'yahoo.com', 'ymail.com', 'aol.com', 'icloud.com', 'me.com', 'mac.com',
  'protonmail.com', 'proton.me', 'zoho.com', 'mail.com', 'gmx.com', 'fastmail.com',
  'comcast.net', 'verizon.net', 'att.net', 'sbcglobal.net', 'bellsouth.net',
  'cox.net', 'charter.net', 'earthlink.net', 'rogers.com', 'sympatico.ca', 'shaw.ca',
  'hotmail.co.uk', 'yahoo.co.uk', 'live.co.uk', 'btinternet.com', 'yahoo.ca', 'yahoo.com.au',
])

// Domains email routing never tries to match to a customer. Deliberately
// different from the contact-sync list below; do not merge them.
export const ROUTING_NOISE_DOMAINS = new Set([
  'gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'clickup.com',
  'teams.mail.microsoft.com', 'fireflies.ai', 'sharepointonline.com', 'avanan-mail.net',
])

// Domains contact sync never creates contacts from.
export const CONTACT_SYNC_NOISE_DOMAINS = new Set([
  ...ROUTING_NOISE_DOMAINS, 'live.com', 'aol.com', 'icloud.com', 'me.com', 'mac.com', 'msn.com',
  'ymail.com', 'googlemail.com', 'protonmail.com', 'proton.me', 'zoho.com', 'mail.com',
  'gmx.com', 'fastmail.com',
])

// Suffixes many unrelated organizations register names under, so the
// registrable name is the third label, not the second. onmicrosoft.com is here
// because every Microsoft 365 tenant gets its own name beneath it.
const SHARED_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'me.uk', 'com.au', 'net.au', 'org.au', 'co.nz', 'co.jp',
  'com.br', 'com.mx', 'com.cn', 'com.hk', 'co.in', 'co.za', 'com.tr', 'com.sg',
  'onmicrosoft.com',
])

const DOMAIN_SHAPE = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/

export function isDomainShape(value) {
  return DOMAIN_SHAPE.test(value)
}

/** The lowercased text after the last @ of an email address; '' without an @. */
export function domainOf(address) {
  const text = String(address ?? '').trim().toLowerCase()
  const at = text.lastIndexOf('@')
  return at >= 0 ? text.slice(at + 1) : ''
}

// A stored customer domain or alias as a bare domain. Tolerates a legacy URL
// and a "*." wildcard. '' for anything that is not one domain, which is how
// subject aliases (they share the alias column) stay out of domain matching.
function bareDomain(value) {
  const text = String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/^(?:www|\*)\./, '')
  return isDomainShape(text) ? text : ''
}

/** Registrable root: mail.acme.com -> acme.com, mail.acme.co.uk -> acme.co.uk. */
export function registrableDomain(domain) {
  const text = String(domain ?? '').trim().toLowerCase()
  const parts = text.split('.')
  if (parts.length <= 2) return text
  const lastTwo = parts.slice(-2).join('.')
  return SHARED_SUFFIXES.has(lastTwo) ? parts.slice(-3).join('.') : lastTwo
}

/** True only when the sender's domain is the customer's domain or beneath it. */
export function domainMatches(senderDomain, customerDomain) {
  const sender = String(senderDomain ?? '').trim().toLowerCase()
  const own = bareDomain(customerDomain)
  if (!sender || !own || SHARED_SUFFIXES.has(own)) return false
  return sender === own || sender.endsWith(`.${own}`)
}

/**
 * Split a customer's routing aliases: comma / newline / semicolon separated,
 * trimmed, blanks dropped. Whitespace is NOT a separator and a leading @ is NOT
 * stripped (#55). Case is preserved; comparisons lowercase.
 */
export function splitAliases(value) {
  return String(value || '').split(/[,\n;]/).map((alias) => alias.trim()).filter(Boolean)
}

/** True when the domain is, or is beneath, the customer's domain or an alias. */
export function customerOwnsDomain(customer, senderDomain) {
  if (!customer) return false
  return [customer.domain, ...splitAliases(customer.routing_aliases)]
    .some((own) => domainMatches(senderDomain, own))
}

/** The subject with every leading reply/forward prefix removed. */
export function normalizeSubject(subject) {
  let normalized = String(subject ?? '')
  let previous
  do {
    previous = normalized
    normalized = normalized.replace(/^(回复:|回覆:|re:|fw:|fwd:)\s*/i, '').trim()
  } while (normalized !== previous)
  return normalized
}
