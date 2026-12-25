type Text = string | null | undefined

export const INTERNAL_DOMAIN: string
export const PERSONAL_EMAIL_DOMAINS: ReadonlySet<string>
export const ROUTING_NOISE_DOMAINS: ReadonlySet<string>
export const CONTACT_SYNC_NOISE_DOMAINS: ReadonlySet<string>
export function isDomainShape(value: string): boolean
export function domainOf(address: Text): string
export function registrableDomain(domain: string): string
export function domainMatches(senderDomain: Text, customerDomain: Text): boolean
export function splitAliases(value: Text): string[]
export function customerOwnsDomain(
  customer: { domain?: string | null; routing_aliases?: string | null } | null | undefined,
  senderDomain: Text,
): boolean
export function normalizeSubject(subject: Text): string
