import { INTERNAL_DOMAIN, domainMatches, domainOf, normalizeSubject } from '../../shared/crm-rules/domains.mjs'
import { senderTrust } from '../lib/email-suggestion.mjs'
import { errorFields, log } from '../lib/log.mjs'
import { extractOrderNumbers } from '../lib/order-patterns.mjs'
import { SCALEDOWN_URL, buildScaledownRoutingRequest, pickScaledownRetailer, retailerOptions } from '../lib/scaledown-router.mjs'
import { resolveSharedDomainCustomer } from '../lib/shared-domain-routing.mjs'
import { extractAddresses } from '../lib/worker-foundation.mjs'
import { upstreamFetch } from '../runtime.mjs'
import {
  activeCustomers, allPrograms, cachedSharedTable, customerLinksByAddress, customersOwningDomain,
  departmentCompanies, fetchIgnoreRules, findDepartment, hasClassifiedCustomerDomain, matchingRetailersByDomain,
  matchOpportunity, matchRetailerByAlias, matchRetailerByCompanyName, matchRetailerBySubjectHistory,
} from './match.mjs'
import {
  departmentLinksOf, isArchivedProgram, isNoiseDomain, isNoiseSender, isOpenProgram,
  matchingAddressRule, matchingSubjectRule, sharedDomainsIn,
} from './rules.mjs'

/** @typedef {import('../runtime.mjs').WorkerRuntime} WorkerRuntime */

export const NO_CUSTOMER_DOMAIN = 'NO_CUSTOMER_DOMAIN'

// Answers whether this sender may file mail under a customer by its text. The
// lookups run only when a message has such text.
function emailSenderTrust(ctx, sender) {
  let trust
  const load = async () => {
    const [owners, links] = await Promise.all([customersOwningDomain(ctx, domainOf(sender) || ''), customerLinksByAddress(ctx)])
    const linked = links.get(String(sender || '').trim().toLowerCase()) || []
    return senderTrust({
      sender,
      internalDomain: INTERNAL_DOMAIN,
      customerIds: [...owners.map(({ id }) => id), ...linked.map((link) => link.company_id)],
    })
  }
  return async (customerId) => {
    trust ??= load()
    return (await trust)(customerId)
  }
}

async function routeSharedDomainEmail(ctx, { sharedDomain, domains, addresses, displayNames, searchText, ignoreRules, trusts }) {
  if (matchingAddressRule(ignoreRules, addresses, true)) return { routing_status: 'SKIPPED', routing_method: 'AUTO_SKIP' }

  const [ownerGroups, links, departmentOwners, programs] = await Promise.all([
    Promise.all(domains.filter((domain) => domainMatches(domain, sharedDomain)).map((domain) => customersOwningDomain(ctx, domain))),
    customerLinksByAddress(ctx), departmentCompanies(ctx), allPrograms(ctx),
  ])
  const candidates = new Map(ownerGroups.flat().map((customer) => [customer.id, customer]))
  const buyerLinks = new Map(addresses.map((address) => [address.toLowerCase(),
    departmentLinksOf(links, address)
      .filter((link) => link.relationship_type === 'buyer' && departmentOwners.get(link.crm_department_id) === link.company_id),
  ]))
  const buyers = new Map([...buyerLinks].map(([address, relationships]) => [address,
    new Set(relationships.map((link) => link.company_id)),
  ]))

  // Match across all companies before picking one. Otherwise a reference shared
  // with another company or a second reference naming it would be hidden.
  const { poNumbers, soNumbers } = extractOrderNumbers(searchText)
  const exactPrograms = programs.filter((row) => !isArchivedProgram(row)).flatMap((row) => {
    if (poNumbers.includes(String(row.production_po_number ?? '').toUpperCase()) ||
      poNumbers.includes(String(row.import_po_number ?? '').toUpperCase())) return [{ row, method: 'PO_NUMBER' }]
    if (soNumbers.includes(String(row.sales_order_number ?? '').toUpperCase())) {
      return [{ row, method: 'SALES_ORDER_NUMBER' }]
    }
    return []
  })
  // References are evidence only from a sender known to one of their customers.
  const known = (await Promise.all(exactPrograms.map(({ row }) => trusts(row.company_id)))).includes(true)
  const [only] = exactPrograms.length === 1 ? exactPrograms : []
  const usable = only && (only.method !== 'SALES_ORDER_NUMBER' || isOpenProgram(only.row)) ? only : null
  const proposed = usable && !known
    ? { suggestion: { method: usable.method, retailer: usable.row.company_id, opportunity: usable.row.id } }
    : {}
  const retailer = resolveSharedDomainCustomer({
    sharedDomain,
    candidateCustomerIds: [...candidates.keys()],
    participantAddresses: addresses,
    displayNames,
    participantMarkers: [...candidates.values()].map(({ id, name }) => ({ customerId: id, markers: [name] })),
    verifiedBuyerCompanies: buyers,
    exactProgramCustomerIds: known ? exactPrograms.map(({ row }) => row.company_id) : [],
  })

  if (!retailer) return { routing_status: 'UNROUTED', routing_method: 'SHARED_DOMAIN_REVIEW', ...proposed }
  if (usable && known) {
    const { row, method } = usable
    return { routing_status: 'ROUTED', routing_method: method, retailer, opportunity: row.id, department: row.department_id }
  }
  const departments = new Set([...buyerLinks.values()].flat()
    .filter((link) => link.company_id === retailer).map((link) => link.crm_department_id))
  if (departments.size === 1) return { routing_status: 'COMPANY_DEPT', routing_method: 'SHARED_DOMAIN_EVIDENCE', retailer, department: [...departments][0], ...proposed }
  return { routing_status: 'COMPANY_ONLY', routing_method: 'SHARED_DOMAIN_EVIDENCE', retailer, ...proposed }
}

/** @param {WorkerRuntime} ctx */
export async function normalizeRoute(ctx, route) {
  const out = {
    retailer: null,
    department: null,
    opportunity: null,
    ...route,
  }
  if (out.opportunity) {
    const opp = (await allPrograms(ctx)).find((r) => r.id === out.opportunity)
    if (opp) {
      out.retailer = opp.company_id || out.retailer || null
      out.department = opp.department_id || null
      out.routing_status = 'ROUTED'
    }
  }
  if (out.department) {
    const owner = (await departmentCompanies(ctx)).get(out.department)
    if (owner) {
      if (!out.retailer) out.retailer = owner
      if (out.retailer !== owner) {
        log('warn', 'route_department_dropped', { departmentId: out.department, departmentCustomerId: owner, customerId: out.retailer })
        out.department = null
        if (!out.opportunity && out.routing_status === 'COMPANY_DEPT') out.routing_status = out.retailer ? 'COMPANY_ONLY' : 'UNROUTED'
      }
    } else {
      out.department = null
      if (!out.opportunity && out.routing_status === 'COMPANY_DEPT') out.routing_status = out.retailer ? 'COMPANY_ONLY' : 'UNROUTED'
    }
  }
  return out
}

// Picks a retailer with ScaleDown when the deterministic rules found none.
// Returns a retailer id or null; below-cutoff answers are discarded.
async function scaledownRetailerFallback(ctx, { subject, bodyText, addresses }) {
  const scaledownKey = (ctx.ai.config ? await ctx.ai.config.getKey('scaledown').catch(() => null) : null) || ctx.env.SCALEDOWN_API_KEY?.trim()
  if (!scaledownKey) {
    if (!ctx.ai.scaledownKeyMissingLogged) log('warn', 'email_ai_routing_disabled', { reason: 'SCALEDOWN_API_KEY is not set' })
    ctx.ai.scaledownKeyMissingLogged = true
    return null
  }
  const retailers = [...await activeCustomers(ctx)].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
  if (!retailers.length) return null
  const options = retailerOptions(retailers)
  let res
  try {
    res = await upstreamFetch(ctx, 'ScaleDown email routing', SCALEDOWN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': scaledownKey },
      body: JSON.stringify(buildScaledownRoutingRequest({ subject, bodyText, addresses, options })),
    }, { timeoutMs: ctx.settings.upstream.SCALEDOWN_FETCH_TIMEOUT_MS })
  } catch (error) {
    log('warn', 'email_ai_routing_skipped', errorFields(error))
    return null
  }
  if (!res.ok) {
    log('warn', 'email_ai_routing_skipped', { reason: `ScaleDown HTTP ${res.status}` })
    return null
  }
  let body
  try {
    body = await res.json()
  } catch {
    log('warn', 'email_ai_routing_skipped', { reason: 'ScaleDown returned invalid JSON' })
    return null
  }
  return pickScaledownRetailer(body, options, ctx.settings.scaledownMinConfidence)
}

// Files a message, or proposes where it belongs. Text in the message (its
// addresses, order numbers, names and the AI's reading of it) files only when
// `sender` is staff or already known to that customer. Otherwise the match is
// returned as `suggestion` for a person, never as `retailer` or `opportunity`.
// A meeting has no sender and is matched as before.
/** @param {WorkerRuntime} ctx */
export async function routeEmail(ctx, { subject, bodyText, addresses, sender = '', displayNames = {}, task = 'email_routing_model', allowAi = true }) {
  const trusts = task === 'email_routing_model' ? emailSenderTrust(ctx, sender) : async () => true
  const searchText = `${subject || ''} ${bodyText || ''}`
  const normalizedSubject = normalizeSubject(subject).toLowerCase()
  const domains = [...new Set(addresses.map(domainOf).filter((d) => d && d !== INTERNAL_DOMAIN))]
  const nonNoiseDomains = domains.filter((d) => !isNoiseDomain(d))
  // A shared-domain address quoted in a forward is not a participant in this
  // message. Do not use it to establish a Customer or department.
  const quotedAddresses = extractAddresses(bodyText)
  const bodyAddresses = quotedAddresses.filter((address) =>
    task !== 'email_routing_model' || !sharedDomainsIn(ctx.sharedRoutingDomains, [domainOf(address)]).length)
  const hasSharedQuote = quotedAddresses.length !== bodyAddresses.length
  const bodyDomains = [...new Set(bodyAddresses.map(domainOf).filter((d) => d && d !== INTERNAL_DOMAIN && !isNoiseDomain(d)))]
  const allAddresses = [...new Set([...addresses, ...bodyAddresses])].map((x) => x.toLowerCase())

  const ignoreRules = await cachedSharedTable(ctx, 'ignore_rules', () => fetchIgnoreRules(ctx))
  if (matchingSubjectRule(ignoreRules, subject)) return { routing_status: 'SKIPPED', routing_method: 'AUTO_SKIP' }

  if (task === 'email_routing_model') {
    const shared = sharedDomainsIn(ctx.sharedRoutingDomains, nonNoiseDomains)
    if (shared.length === 1) {
      return routeSharedDomainEmail(ctx, { sharedDomain: shared[0], domains: nonNoiseDomains, addresses, displayNames, searchText, ignoreRules, trusts })
    }
    if (shared.length > 1) return { routing_status: 'UNROUTED', routing_method: 'SHARED_DOMAIN_REVIEW' }
  }

  let retailer = null
  let routingMethod = 'EMAIL_DOMAIN'
  let customerDomainPresent = false
  let suggestion = /** @type {{ method: string, retailer: string | null, opportunity: string | null } | null} */ (null)
  const proposeCustomer = async (method, customerId) => {
    if (await trusts(customerId)) { retailer = customerId; routingMethod = method }
    else suggestion ??= { method, retailer: customerId, opportunity: null }
  }

  const aliasRetailer = hasSharedQuote ? null : await matchRetailerByAlias(ctx, normalizedSubject)
  if (aliasRetailer) await proposeCustomer('SUBJECT_ALIAS', aliasRetailer.id)

  for (const domain of nonNoiseDomains) {
    const row = await matchingRetailersByDomain(ctx, domain)
    if (row) {
      customerDomainPresent = true
      if (!retailer) { retailer = row.id; routingMethod = 'EMAIL_DOMAIN' }
    }
  }

  if (!retailer && bodyText) {
    const matches = []
    for (const domain of bodyDomains) {
      const row = await matchingRetailersByDomain(ctx, domain)
      if (row && !matches.includes(row.id)) matches.push(row.id)
    }
    if (matches.length === 1) await proposeCustomer('THREAD_EMAIL_DOMAIN', matches[0])
  }

  // Only email that carries a customer domain is sales email. A customer domain
  // either matches a customer outright or is classified Active/Potential
  // Customer on the Customers page but not yet routed to one (it then waits in
  // the Email Routing Domains tab). Everything else is skipped as not
  // customer-related; reroute rechecks those once a domain gets routed.
  if (task === 'email_routing_model' && !customerDomainPresent && !retailer && !suggestion && !(await hasClassifiedCustomerDomain(ctx, [...nonNoiseDomains, ...bodyDomains]))) {
    return { routing_status: 'SKIPPED', routing_method: NO_CUSTOMER_DOMAIN }
  }
  if (hasSharedQuote && !retailer) return { routing_status: 'UNROUTED', routing_method: 'SHARED_DOMAIN_REVIEW', ...(suggestion ? { suggestion } : {}) }

  if (!retailer) {
    const subjectHistory = await matchRetailerBySubjectHistory(ctx, normalizedSubject)
    if (subjectHistory) await proposeCustomer('SUBJECT_HISTORY', subjectHistory.id)
  }

  const addressRule = matchingAddressRule(ignoreRules, addresses, customerDomainPresent)
  if (addressRule) return { routing_status: 'SKIPPED', routing_method: 'AUTO_SKIP' }

  if (!retailer) {
    const companyName = await matchRetailerByCompanyName(ctx, subject)
    if (companyName) await proposeCustomer('COMPANY_NAME_FUZZY', companyName.id)
  }

  const byText = retailer && bodyAddresses.length > 0 && await trusts(retailer)
  const department = await findDepartment(ctx, retailer, byText ? allAddresses : addresses)
  const opportunity = await matchOpportunity(ctx, { retailer: retailer ?? suggestion?.retailer ?? null, department, subject, bodyText })
  if (opportunity && !(await trusts(opportunity.row.retailer))) {
    suggestion = { method: opportunity.method, retailer: opportunity.row.retailer, opportunity: opportunity.row.id }
  } else if (opportunity) {
    return {
      routing_status: 'ROUTED',
      routing_method: opportunity.method,
      opportunity: opportunity.row.id,
      retailer: opportunity.row.retailer || retailer || null,
      department: opportunity.row.department || null,
    }
  }

  // A proposed customer gives way to a filed one; a proposed program does not.
  const proposed = suggestion && (suggestion.opportunity || !retailer) ? { suggestion } : {}
  if (!retailer && suggestion) return { routing_status: 'UNROUTED', routing_method: null, ...proposed }
  if (!retailer && addresses.some((a) => isNoiseSender(a, customerDomainPresent))) return { routing_status: 'SKIPPED', routing_method: 'AUTO_SKIP' }
  if (!retailer && !nonNoiseDomains.length) return { routing_status: 'SKIPPED', routing_method: 'AUTO_SKIP' }

  if (retailer && department) return { routing_status: 'COMPANY_DEPT', routing_method: routingMethod, retailer, department, ...proposed }
  if (retailer) return { routing_status: 'COMPANY_ONLY', routing_method: routingMethod, retailer, ...proposed }

  const aiRetailer = allowAi ? await scaledownRetailerFallback(ctx, { subject, bodyText, addresses: allAddresses }) : null
  if (aiRetailer) {
    const aiDepartment = await findDepartment(ctx, aiRetailer, allAddresses)
    const aiOpportunity = await matchOpportunity(ctx, { retailer: aiRetailer, department: aiDepartment, subject, bodyText })
    if (!(await trusts(aiRetailer))) {
      return {
        routing_status: 'UNROUTED',
        routing_method: null,
        suggestion: { method: 'AI_ROUTER', retailer: aiRetailer, opportunity: aiOpportunity?.row.id ?? null },
      }
    }
    if (aiOpportunity) return { routing_status: 'ROUTED', routing_method: 'AI_ROUTER', opportunity: aiOpportunity.row.id, retailer: aiOpportunity.row.retailer || aiRetailer, department: aiOpportunity.row.department || null }
    if (aiDepartment) return { routing_status: 'COMPANY_DEPT', routing_method: 'AI_ROUTER', retailer: aiRetailer, department: aiDepartment }
    return { routing_status: 'COMPANY_ONLY', routing_method: 'AI_ROUTER', retailer: aiRetailer }
  }

  // routing_method is set explicitly (null when none): a row rechecked from
  // SKIPPED back to UNROUTED must not keep its old 'no customer domain' label.
  return { routing_status: 'UNROUTED', routing_method: null }
}
