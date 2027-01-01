import { CONTACT_SYNC_NOISE_DOMAINS, INTERNAL_DOMAIN, domainOf } from '../../shared/crm-rules/domains.mjs'
import { fetchAllRows, must } from '../lib/database.mjs'
import { errorFields, log } from '../lib/log.mjs'
import { extractAddresses } from '../lib/worker-foundation.mjs'
import { CONTACT_ID_BATCH, customersOwningDomain } from '../routing/match.mjs'
import {
  domainToCompanyName, isExactDomain, isNoiseDomain, isNoiseSender, personNameFromEmail, soleOwner,
} from '../routing/rules.mjs'

const AMBIGUOUS_DOMAIN = Symbol('ambiguous customer domain')

async function recordIngestedDomain(ctx, domain, sender = null, subject = null, displayName = null) {
  must(await ctx.sb.schema('crm').rpc('record_ingested_domain', {
    p_domain: domain,
    p_sender: sender,
    p_subject: subject,
    p_display_name: displayName,
  }))
}

// Contact sync links a domain to the Customer record that carries it as its own
// domain. That link is not evidence of who owns an individual email.
async function customerForDomain(ctx, domain) {
  const owners = await customersOwningDomain(ctx, domain)
  if (!owners.length) return null
  if (owners.length === 1) return owners[0].id
  const ownDomain = (r) => [r.domain]
  const holder = soleOwner(domain, owners, ownDomain, isExactDomain) || soleOwner(domain, owners, ownDomain)
  if (holder) return holder.id
  log('warn', 'contact_sync_domain_ambiguous', { domain, customers: owners.length, customerIds: owners.map((r) => r.id) })
  return AMBIGUOUS_DOMAIN
}

// Existing contacts for up to CONTACT_ID_BATCH addresses, and their buyer links.
async function contactsWithBuyerLinks(ctx, addresses) {
  const contacts = must(await ctx.core('contact').select('id,email').in('email', addresses))
  const links = contacts.length
    ? must(await ctx.core('contact_company').select('contact_id,company_id')
      .in('contact_id', contacts.map(({ id }) => id)).eq('relationship_type', 'buyer'))
    : []
  return {
    contactIds: new Map(contacts.map(({ id, email }) => [email.toLowerCase(), id])),
    links: new Set(links.map((link) => `${link.contact_id}:${link.company_id}`)),
  }
}

export async function contactSync(ctx) {
  const rows = await fetchAllRows(() => ctx.crm('email_message').select('id,subject,sender,recipients'))
  const subjectByDomain = new Map()
  const senderByDomain = new Map()
  const emailCountByDomain = new Map()
  for (const row of rows) {
    const rowDomains = new Set()
    for (const address of extractAddresses(`${row.sender || ''} ${row.recipients || ''}`)) {
      const domain = domainOf(address)
      if (!domain) continue
      if (!subjectByDomain.has(domain) && row.subject) subjectByDomain.set(domain, row.subject)
      if (!senderByDomain.has(domain)) senderByDomain.set(domain, address)
      rowDomains.add(domain)
    }
    for (const domain of rowDomains) emailCountByDomain.set(domain, (emailCountByDomain.get(domain) || 0) + 1)
  }
  const addresses = [...new Set(rows.flatMap((row) => extractAddresses(`${row.sender || ''} ${row.recipients || ''}`)))]
    .filter((address) => {
      const domain = domainOf(address)
      return domain && domain !== INTERNAL_DOMAIN && !CONTACT_SYNC_NOISE_DOMAINS.has(domain) && !isNoiseDomain(domain) && !isNoiseSender(address)
    })
  let retailersCreated = 0
  let buyersCreated = 0
  let failures = 0
  const addressFailed = (address, error) => {
    failures += 1
    log('error', 'contact_sync_address_failed', { domain: domainOf(address), ...errorFields(error) })
  }
  // The stored domain ignores case; a Map does not, so keys are lower case.
  const storedTotals = new Map((await fetchAllRows(() => ctx.crm('ingested_domain').select('id,domain,email_count')))
    .map((row) => [row.domain.toLowerCase(), row.email_count]))
  const retailerByDomain = new Map()
  const customerAddresses = []
  for (const address of addresses) {
    try {
      const domain = domainOf(address)
      if (!retailerByDomain.has(domain)) {
        const customerId = await customerForDomain(ctx, domain)
        if (customerId === AMBIGUOUS_DOMAIN) {
          retailerByDomain.set(domain, null)
          continue
        }
        const total = emailCountByDomain.get(domain) || 1
        const stored = storedTotals.get(domain)
        if (!customerId && stored !== total) {
          // The RPC moves "last seen", so it runs only for a new domain or new
          // mail. A total that went down is corrected without it.
          if (stored === undefined || stored < total) {
            await recordIngestedDomain(ctx, domain, senderByDomain.get(domain) || address, subjectByDomain.get(domain) || null, domainToCompanyName(domain))
          }
          // The RPC adds 1 per call, so pin the true email total.
          must(await ctx.crm('ingested_domain').update({ email_count: total }).eq('domain', domain))
          retailersCreated += 1
        }
        retailerByDomain.set(domain, customerId)
      }
      const customerId = retailerByDomain.get(domain)
      if (customerId) customerAddresses.push({ address, customerId })
    } catch (error) {
      addressFailed(address, error)
    }
  }
  for (let i = 0; i < customerAddresses.length; i += CONTACT_ID_BATCH) {
    const group = customerAddresses.slice(i, i + CONTACT_ID_BATCH)
    let known
    try {
      known = await contactsWithBuyerLinks(ctx, group.map(({ address }) => address))
    } catch (error) {
      // Unknown is not new: creating contacts here would duplicate them.
      for (const { address } of group) addressFailed(address, error)
      continue
    }
    for (const { address, customerId } of group) {
      try {
        let contactId = known.contactIds.get(address)
        // No unique index guards the address, so look again just before creating.
        contactId ||= must(await ctx.core('contact').select('id').eq('email', address).limit(1))[0]?.id
        if (!contactId) {
          const contact = must(await ctx.core('contact').insert({
            full_name: personNameFromEmail(address),
            email: address,
          }).select('id').single())
          contactId = contact.id
          buyersCreated += 1
        }
        // An existing contact is not enough: when the company-link write failed
        // on an earlier run the contact existed unlinked and every later run
        // skipped it. Check for the link itself and (re)create it when missing.
        if (known.links.has(`${contactId}:${customerId}`)) continue
        must(await ctx.core('contact_company').upsert({
          contact_id: contactId,
          company_id: customerId,
          relationship_type: 'buyer',
          scope: 'COMPANY_WIDE',
          contact_type: 'OTHER',
        }, { onConflict: 'contact_id,company_id,relationship_type', ignoreDuplicates: true }))
      } catch (error) {
        addressFailed(address, error)
      }
    }
  }
  log('info', 'contact_sync_done', {
    domainsRecorded: retailersCreated, contactsCreated: buyersCreated, evaluated: addresses.length, failed: failures,
    message: `contact-sync: ${retailersCreated} ingested domains recorded, ${buyersCreated} customer contacts created, ${addresses.length} addresses evaluated${failures ? `, ${failures} failed` : ''}`,
  })
  if (failures) throw new Error(`contact-sync: ${failures} address syncs failed`)
}

export async function recordUnknownDomainsFromAddresses(ctx, addresses, subject = null, displayNameByDomain = new Map()) {
  const domains = [...new Set(addresses.map(domainOf))]
    .filter((domain) => domain && domain !== INTERNAL_DOMAIN && !CONTACT_SYNC_NOISE_DOMAINS.has(domain) && !isNoiseDomain(domain))
  let recorded = 0
  for (const domain of domains) {
    if (await customerForDomain(ctx, domain)) continue
    await recordIngestedDomain(ctx, domain, null, subject, displayNameByDomain.get(domain) || domainToCompanyName(domain))
    recorded += 1
  }
  return recorded
}
