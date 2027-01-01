import { customerOwnsDomain, domainMatches, normalizeSubject, splitAliases } from '../../shared/crm-rules/domains.mjs'
import { fetchAllRows, must } from '../lib/database.mjs'
import { extractOrderNumbers } from '../lib/order-patterns.mjs'
import {
  aliasMatchesSubject, companyNameScore, departmentLinksOf, isArchivedProgram, isExactDomain,
  isOpenProgram, pickUniqueBest, soleOwner, subjectNamesProgram,
} from './rules.mjs'

/** @typedef {import('../runtime.mjs').WorkerRuntime} WorkerRuntime */

const CUSTOMERS = ['ACTIVE_CUSTOMER', 'POTENTIAL_CUSTOMER']

// Routing reads the same reference data (ignore rules, the customer list) for
// every single message. That was invisible while a run only ever saw ~1000
// messages; now that paging is fixed, reroute walks 12k+ and the repeat reads
// dominate its runtime. Cache them briefly: long enough to make a batch run
// cheap, short enough that live ingest still picks up an edit made minutes ago.
const REFERENCE_TTL_MS = 60_000

// A shared lookup table could not be read. Every message is matched against
// these tables, so this is never one message's own failure: a batch run stops.
export class SharedTableError extends Error {
  constructor(cause) {
    super(cause.message, { cause })
    this.name = 'SharedTableError'
    this.code = cause.code
  }
}

/** @param {WorkerRuntime} ctx */
export function cachedSharedTable(ctx, key, load) {
  return cachedReference(ctx, key, async () => {
    try { return await load() } catch (error) { throw new SharedTableError(error) }
  })
}

/** @param {WorkerRuntime} ctx */
async function cachedReference(ctx, key, load) {
  const referenceCache = ctx.cache.reference
  const now = Date.now()
  const hit = referenceCache.get(key)
  if (hit && now - hit.at < REFERENCE_TTL_MS) return hit.value
  // Per-domain keys make this map unbounded in the long-running
  // fireflies-server, so drop expired entries whenever we miss.
  for (const [k, entry] of referenceCache) if (now - entry.at >= REFERENCE_TTL_MS) referenceCache.delete(k)
  const value = await load()
  referenceCache.set(key, { at: Date.now(), value })
  return value
}

// --- Supabase query helpers ---------------------------------------------------

// Every Active/Potential customer, read in full once and shared by the domain
// match, the name match and the AI fallback. The array is cached: callers must
// not sort or change it in place.
export function activeCustomers(ctx) {
  return cachedSharedTable(ctx, 'customers:active', () => fetchAllRows(() =>
    ctx.core('customer').select('id,name,domain,routing_aliases,customer_status').in('customer_status', CUSTOMERS)))
}

// The customers that own a sender's domain: equal to, or a subdomain of, their
// domain or an alias. The rule itself lives in shared/crm-rules, never here and
// never in a database text search, which also finds unrelated domains that
// merely contain the same letters (#99).
export function customersOwningDomain(ctx, domain) {
  return cachedReference(ctx, `customers:domain:${domain}`, async () =>
    (await activeCustomers(ctx)).filter((customer) => customerOwnsDomain(customer, domain)))
}

export async function matchingRetailersByDomain(ctx, domain) {
  const owners = await customersOwningDomain(ctx, domain)
  if (owners.length <= 1) return owners[0] || null
  // Tie-breaks, exact matches first: a domain routed by hand (listed in a
  // customer's routing aliases from the Email Routing page), then the customer
  // that has it as its own domain. Anything left is ambiguous and stays unrouted
  // rather than being guessed at.
  const aliases = (r) => splitAliases(r.routing_aliases)
  const ownDomain = (r) => [r.domain]
  return soleOwner(domain, owners, aliases, isExactDomain) || soleOwner(domain, owners, ownDomain, isExactDomain) ||
    soleOwner(domain, owners, aliases) || soleOwner(domain, owners, ownDomain)
}

export async function matchRetailerByAlias(ctx, normalizedSubject) {
  const rows = await cachedSharedTable(ctx, 'customers:aliases', () => fetchAllRows(() => ctx.core('customer')
    .select('id,name,routing_aliases')
    .in('customer_status', CUSTOMERS)
    .not('routing_aliases', 'is', null)))
  const matches = rows.filter((r) => splitAliases(r.routing_aliases).some((a) => aliasMatchesSubject(a, normalizedSubject)))
  return matches.length === 1 ? matches[0] : null
}

export async function matchRetailerByCompanyName(ctx, subject) {
  const rows = await activeCustomers(ctx)
  return pickUniqueBest(rows.map((r) => ({ row: r, score: companyNameScore(subject, r.name) })), 0.7)
}

export async function matchRetailerBySubjectHistory(ctx, normalizedSubject) {
  if (!normalizedSubject || normalizedSubject.length < 8) return null
  const probe = normalizedSubject.slice(0, 80)
  const rows = must(await ctx.crm('email_message')
    .select('id,subject,company_id')
    .in('routing_status', ['ROUTED', 'COMPANY_ONLY', 'COMPANY_DEPT'])
    .not('company_id', 'is', null)
    .ilike('subject', `%${probe}%`)
    .limit(50))
  const ids = [...new Set(rows.filter((r) => normalizeSubject(r.subject).toLowerCase() === normalizedSubject).map((r) => r.company_id).filter(Boolean))]
  return ids.length === 1 ? { id: ids[0] } : null
}

// The small tables every routed message is matched against. Each is read in full
// once per cache lifetime and matched in memory: one request per message made
// reroute the largest source of database requests in the CRM (#118). A failed
// load throws and is never cached, so nothing is routed on partial data.

// Customer id -> its own order-number patterns. Inactive customers count too,
// because subject history can route to one, so activeCustomers cannot serve.
function customerOrderPatterns(ctx) {
  return cachedSharedTable(ctx, 'customers:order-patterns', async () => new Map(
    (await fetchAllRows(() => ctx.core('customer').select('id,so_patterns').not('so_patterns', 'is', null)))
      .map((r) => [r.id, r.so_patterns])))
}

export async function orderPatternsFor(ctx, retailer) {
  return retailer ? (await customerOrderPatterns(ctx)).get(retailer) || '' : ''
}

// Every program in id order, closed and archived ones included: a PO still
// matches after its program closes, and normalizeRoute looks programs up by id.
export function allPrograms(ctx) {
  return cachedSharedTable(ctx, 'programs', () => fetchAllRows(() => ctx.crm('opportunity')
    .select('id,name,stage,status,company_id,department_id,sales_order_number,production_po_number,import_po_number')))
}

// Department id -> the customer it belongs to.
export function departmentCompanies(ctx) {
  return cachedSharedTable(ctx, 'departments:company', async () => new Map(
    (await fetchAllRows(() => ctx.crm('department').select('id,company_id'))).map((r) => [r.id, r.company_id])))
}

// Contact address -> its customer links. core.contact.email ignores case, a
// Map does not, so keys are lower case; look them up in lower case.
export const CONTACT_ID_BATCH = 100
export function customerLinksByAddress(ctx) {
  return cachedSharedTable(ctx, 'contacts:customer-links', async () => {
    const linksByContact = new Map()
    for (const link of await fetchAllRows(() => ctx.core('contact_company')
      .select('id,contact_id,company_id,crm_department_id,relationship_type,scope'))) {
      linksByContact.set(link.contact_id, [...(linksByContact.get(link.contact_id) || []), link])
    }
    const contactIds = [...linksByContact.keys()]
    const byAddress = new Map()
    for (let i = 0; i < contactIds.length; i += CONTACT_ID_BATCH) {
      const contacts = must(await ctx.core('contact').select('id,email').in('id', contactIds.slice(i, i + CONTACT_ID_BATCH)))
      for (const contact of contacts) {
        if (!contact.email) continue
        const address = contact.email.toLowerCase()
        byAddress.set(address, [...(byAddress.get(address) || []), ...linksByContact.get(contact.id)])
      }
    }
    return byAddress
  })
}

export async function findDepartment(ctx, retailer, addresses) {
  if (!retailer || !addresses.length) return null
  const linksByAddress = await customerLinksByAddress(ctx)
  const deptIds = new Set(addresses.flatMap((address) => departmentLinksOf(linksByAddress, address))
    .filter((link) => link.company_id === retailer)
    .map((link) => link.crm_department_id))
  return deptIds.size === 1 ? [...deptIds][0] : null
}

// Finds the program a message identifies: by PO number, then sales-order number,
// then its full name in the subject. `from` says where the evidence was found.
// It never judges who sent the message.
/** @param {WorkerRuntime} ctx */
export async function matchOpportunity(ctx, { retailer, department, subject, bodyText }) {
  const patterns = await orderPatternsFor(ctx, retailer)
  const all = extractOrderNumbers(`${subject || ''} ${bodyText || ''}`, patterns, retailer)
  const inSubject = all.poNumbers.length || all.soNumbers.length
    ? extractOrderNumbers(subject, patterns, retailer)
    : all
  const found = (method, program, from) =>
    ({ method, from, row: { id: program.id, retailer: program.company_id, department: program.department_id } })

  // Every program is in play when no customer is known.
  const programs = (await allPrograms(ctx)).filter((r) => !isArchivedProgram(r) && (!retailer || r.company_id === retailer))
  for (const po of new Set([...inSubject.poNumbers, ...all.poNumbers])) {
    const rows = programs.filter((r) => r.production_po_number === po || r.import_po_number === po)
    if (rows.length === 1) return found('PO_NUMBER', rows[0], inSubject.poNumbers.includes(po) ? 'subject' : 'body')
  }

  const openPrograms = programs.filter(isOpenProgram)
  for (const [from, { soNumbers }] of /** @type {const} */ ([['subject', inSubject], ['body', all]])) {
    const so = openPrograms.find((r) => r.sales_order_number && soNumbers.includes(String(r.sales_order_number).toUpperCase()))
    if (so) return found('SALES_ORDER_NUMBER', so, from)
  }

  const named = openPrograms.filter((r) => subjectNamesProgram(subject, r.name))
  if (named.length === 1) return found(department ? 'OPPORTUNITY_FUZZY_DEPARTMENT' : 'OPPORTUNITY_FUZZY', named[0], 'subject')
  return null
}

// Domains classified Active/Potential Customer on the Customers page.
export async function hasClassifiedCustomerDomain(ctx, domains) {
  if (!domains.length) return false
  const classified = await cachedSharedTable(ctx, 'ingested_domains:customer', async () => new Set(
    (await fetchAllRows(() => ctx.crm('ingested_domain').select('id,domain').in('status', ['ACTIVE_CUSTOMER', 'POTENTIAL_CUSTOMER'])))
      .map((r) => String(r.domain || '').toLowerCase())))
  return domains.some((d) => [...classified].some((c) => domainMatches(d, c)))
}

export function fetchIgnoreRules(ctx) {
  return fetchAllRows(() => ctx.crm('ignore_rule').select('id,pattern,match_type,rule_type'))
}
