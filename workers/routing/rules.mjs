import { ROUTING_NOISE_DOMAINS, domainMatches, domainOf, normalizeSubject } from '../../shared/crm-rules/domains.mjs'
import { suggestionColumns } from '../lib/email-suggestion.mjs'
import { extractAddresses } from '../lib/worker-foundation.mjs'

const NOISE_PREFIXES = ['notification.', 'news.', 'nl.']
const NOISE_SENDER_PATTERNS = ['no-reply@', 'noreply@', 'donotreply@', 'notifications@', 'support@', 'billing@']

const COMPANY_NAME_STOPWORDS = new Set([
  'corp', 'inc', 'llc', 'ltd', 'company', 'group', 'holdings', 'enterprises', 'international',
  'global', 'national', 'american', 'retail', 'wholesale', 'trading', 'stores', 'store', 'brands',
  'outlet', 'outlets', 'factory',
])

// --- Pure helpers retained from the legacy worker; no backend coupling --------
export function isNoiseDomain(domain) { return ROUTING_NOISE_DOMAINS.has(domain) || NOISE_PREFIXES.some((p) => domain.startsWith(p)) }
export function isNoiseSender(address, isCustomerDomain = false) {
  const lower = String(address || '').toLowerCase()
  if (lower.startsWith('info@') && !isCustomerDomain) return true
  return NOISE_SENDER_PATTERNS.some((p) => lower.startsWith(p))
}
const nameWords = (text) => String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []
// True when the subject holds the full program name as whole words in order,
// ignoring case, punctuation and spacing. A name with fewer than two words of
// three or more letters is too common to identify a program.
export function subjectNamesProgram(subject, name) {
  const words = nameWords(name)
  if (words.filter((word) => (word.match(/\p{L}/gu) || []).length >= 3).length < 2) return false
  return ` ${nameWords(subject).join(' ')} `.includes(` ${words.join(' ')} `)
}
export function companyNameScore(subject, companyName) {
  const tokens = String(companyName || '').toLowerCase().split(/\W+/).filter((t) => t.length >= 4 && !COMPANY_NAME_STOPWORDS.has(t))
  const subjectLower = String(subject || '').toLowerCase()
  if (!tokens.length) return 0
  return tokens.filter((t) => subjectLower.includes(t)).length / tokens.length
}

export function participantAddresses(message) {
  return [
    message.from?.emailAddress?.address,
    ...(message.toRecipients || []).map((r) => r.emailAddress?.address),
    ...(message.ccRecipients || []).map((r) => r.emailAddress?.address),
  ].filter(Boolean).map((x) => x.toLowerCase())
}
export function displayNameMap(message) {
  const map = {}
  const add = (e) => { if (e?.address && e?.name) map[e.address.toLowerCase()] = e.name }
  add(message.from?.emailAddress)
  for (const r of message.toRecipients || []) add(r.emailAddress)
  for (const r of message.ccRecipients || []) add(r.emailAddress)
  return map
}
export function aliasMatchesSubject(alias, normalizedSubject) {
  const a = String(alias || '').trim().toLowerCase()
  if (!a || a.includes('@') || a.includes('.')) return false
  return new RegExp(`(^|[^a-z0-9])${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`, 'i').test(normalizedSubject)
}
export function domainToCompanyName(domain) {
  const stem = String(domain || '').split('.')[0] || domain
  return stem.split(/[-_]/).map((p) => p[0]?.toUpperCase() + p.slice(1)).join(' ')
}
export function personNameFromEmail(email) {
  return String(email || '').split('@')[0].split(/[._-]/).filter(Boolean).map((p) => p[0]?.toUpperCase() + p.slice(1)).join(' ') || email
}
export function sharedDomainsIn(sharedRoutingDomains, domains) {
  return sharedRoutingDomains.filter((shared) => domains.some((domain) => domainMatches(domain, shared)))
}
export function pickUniqueBest(scoredRows, threshold) {
  const sorted = scoredRows.filter((r) => r.score >= threshold).sort((a, b) => b.score - a.score)
  if (!sorted.length) return null
  if (sorted.length > 1 && sorted[0].score === sorted[1].score) return null
  return sorted[0].row
}

export function isExactDomain(domain, own) { return domain === String(own || '').trim().toLowerCase() }

export function soleOwner(domain, owners, domainsOf, matches = domainMatches) {
  const found = owners.filter((r) => domainsOf(r).some((own) => matches(domain, own)))
  return found.length === 1 ? found[0] : null
}

// A program without a stage is open: the Pipeline shows it in the first stage.
export function isOpenProgram(program) {
  return !['CLOSED', 'SHIPPED'].includes(program.stage)
}

// Removing a program archives it and leaves its stage alone. It must never
// collect new mail.
export function isArchivedProgram(program) {
  return program.status === 'archived'
}

export function departmentLinksOf(linksByAddress, address) {
  return (linksByAddress.get(address.toLowerCase()) || []).filter((link) => link.scope === 'DEPARTMENT' && link.crm_department_id)
}

// Convert a route result's relation keys to crm.* column names.
export function routeColumns(route) {
  const out = {}
  if ('routing_status' in route) out.routing_status = route.routing_status
  if ('routing_method' in route) out.routing_method = route.routing_method
  if ('retailer' in route) out.company_id = route.retailer || null
  if ('department' in route) out.department_id = route.department || null
  if ('opportunity' in route) out.opportunity_id = route.opportunity || null
  if (route.suggestion) Object.assign(out, suggestionColumns(route.suggestion))
  return out
}

export function storedSharedDomain(sharedRoutingDomains, row) {
  if (row.routing_method === 'SHARED_DOMAIN_REVIEW' || row.routing_method === 'SHARED_DOMAIN_EVIDENCE') return true
  const storedAddresses = extractAddresses(`${row.sender || ''} ${row.recipients || ''} ${row.body_preview || ''}`)
  return sharedDomainsIn(sharedRoutingDomains, storedAddresses.map(domainOf)).length > 0
}

// The only subject-rule matcher: routeEmail (on arrival) and applyIgnoreRules
// (the sweep) must always give the same email the same answer.
export function matchingSubjectRule(rules, subject) {
  return rules.find((rule) => ruleTypeOf(rule) === 'SUBJECT' && subjectMatchesRule(subject, rule)) || null
}

function subjectMatchesRule(subject, rule) {
  const pattern = String(rule.pattern || '').trim().toLowerCase()
  if (!pattern) return false
  const normalized = normalizeSubject(subject).toLowerCase()
  const matchType = rule.match_type || 'CONTAINS'
  return (
    (matchType === 'EXACT' && normalized === pattern) ||
    (matchType === 'STARTS_WITH' && normalized.startsWith(pattern)) ||
    (matchType === 'CONTAINS' && normalized.includes(pattern))
  )
}

export function ruleTypeOf(rule) {
  const value = String(rule?.rule_type || '').trim().toUpperCase()
  return value === 'DOMAIN' || value === 'EMAIL_ADDRESS' || value === 'SUBJECT' ? value : 'SUBJECT'
}

export function addressRuleMatches(rule, addresses) {
  const type = ruleTypeOf(rule)
  if (type === 'SUBJECT') return false
  const pattern = String(rule?.pattern || '').trim().toLowerCase().replace(/^@/, '')
  if (!pattern) return false
  const normalized = addresses.map((address) => String(address || '').trim().toLowerCase())
  if (type === 'EMAIL_ADDRESS') return normalized.includes(pattern)
  return normalized.some((address) => domainOf(address) === pattern)
}

export function matchingAddressRule(rules, addresses, customerDomainPresent) {
  if (customerDomainPresent) return null
  return rules.find((rule) => addressRuleMatches(rule, addresses)) || null
}
