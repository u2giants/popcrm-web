import { fetchAllRows, must } from '../lib/database.mjs'
import { suggestionChange } from '../lib/email-suggestion.mjs'
import { errorFields, log } from '../lib/log.mjs'
import { extractAddresses, mayReroute } from '../lib/worker-foundation.mjs'
import { SharedTableError, customersOwningDomain } from '../routing/match.mjs'
import { NO_CUSTOMER_DOMAIN, normalizeRoute, routeEmail } from '../routing/route-email.mjs'
import { routeColumns, storedSharedDomain } from '../routing/rules.mjs'
import { updateOpportunitySummary } from './summarize.mjs'

const ROUTABLE_STATUSES = ['UNROUTED', 'COMPANY_ONLY', 'COMPANY_DEPT', 'CUSTOMER_EMAIL_NO_COMPANY']

// One reroute write, as a compare-and-set: it only lands while the row still
// carries the routing status, method and company the decision was made from. A
// zero-row result means someone changed the row mid-run; that is neither an
// overwrite nor an error, only a decision made on a stale snapshot.
export function buildRerouteWrite(updateBuilder, row) {
  let query = updateBuilder.eq('id', row.id).eq('routing_status', row.routing_status).select('id')
  query = row.routing_method == null ? query.is('routing_method', null) : query.eq('routing_method', row.routing_method)
  query = row.company_id ? query.eq('company_id', row.company_id) : query.is('company_id', null)
  // A person may have decided the suggestion since the row was read.
  if (!('suggestion_state' in row)) return query
  return row.suggestion_state == null ? query.is('suggestion_state', null) : query.eq('suggestion_state', row.suggestion_state)
}

// This many failures in a row mean the database or network is down, not that
// single messages are bad: stop instead of failing through thousands of rows.
const REROUTE_FAILURE_STREAK_LIMIT = 25

export async function runReroute({ fetchRows, routeMessage, updateRow, suggestRow = undefined, refreshSummary, log: write = log }) {
  const rows = await fetchRows()
  let updated = 0
  let changedUnderneath = 0
  let evaluated = 0
  let failed = 0
  let failuresInARow = 0
  // Improved programs are collected while walking and summarised once each
  // after the loop: 40 improved messages of one program cost one paid
  // summary, not 40.
  const improvedPrograms = new Set()
  for (const row of rows) {
    evaluated += 1
    try {
      const route = row.routing_method === 'MANUAL' ? null : await routeMessage(row)
      if (route) {
        const recheck = row.routing_status === 'SKIPPED'
        const demote = !row.company_id && route.routing_method === NO_CUSTOMER_DOMAIN && row.routing_status === 'UNROUTED'
        const apply = recheck ? route.routing_status !== 'SKIPPED' : demote || mayReroute(row, route)
        if (apply) {
          const written = await updateRow(row, route)
          if (written > 0) {
            updated += 1
            if (route.opportunity) improvedPrograms.add(route.opportunity)
          } else if (written === 0) changedUnderneath += 1
        } else {
          const change = suggestionChange(row, route.suggestion)
          if (change && suggestRow && (await suggestRow(row, change)) === 0) changedUnderneath += 1
        }
      }
      failuresInARow = 0
    } catch (error) {
      if (error instanceof SharedTableError) throw error
      failed += 1
      failuresInARow += 1
      // Id and reason only: subjects and addresses never enter the log.
      write('warn', 'reroute_message_failed', { emailId: row.id, ...errorFields(error) })
      if (failuresInARow >= REROUTE_FAILURE_STREAK_LIMIT) {
        throw new Error(`reroute: stopped after ${failuresInARow} failures in a row, ${evaluated} of ${rows.length} messages evaluated`, { cause: error })
      }
    }
    if (evaluated % 500 === 0) write('info', 'reroute_progress', { evaluated, total: rows.length, improved: updated })
  }
  write('info', 'reroute_done', {
    evaluated, improved: updated, changedUnderneath, failed,
    message: `reroute: ${evaluated} messages evaluated, ${updated} improved, ${changedUnderneath} changed underneath${failed ? `, ${failed} failed` : ''}`,
  })
  // Before the failures are reported, so a failed message never costs an
  // improved program its summary. A stopped run does not get here.
  for (const programId of improvedPrograms) {
    try { await refreshSummary(programId) } catch (error) { write('warn', 'summary_skipped', { opportunityId: programId, ...errorFields(error) }) }
  }
  // The run finishes the remaining rows first, then reports the failures by
  // exiting non-zero: a job that could not handle a message must show as failed.
  if (failed) throw new Error(`reroute: ${failed} of ${evaluated} messages failed`)
  return { evaluated, updated, changedUnderneath, failed }
}

export async function reroute(ctx) {
  const columns = 'id,subject,body_preview,sender,recipients,routing_status,routing_method,company_id,suggested_company_id,suggested_opportunity_id,suggestion_state'
  const sharedOwners = new Set((await Promise.all(ctx.sharedRoutingDomains.map((domain) => customersOwningDomain(ctx, domain)))).flat().map(({ id }) => id))
  await runReroute({
    fetchRows: async () => [
      ...await fetchAllRows(() => ctx.crm('email_message').select(columns).in('routing_status', ROUTABLE_STATUSES)),
      // Recheck mail skipped for having no customer domain: a domain routed since
      // may now make it sales email.
      ...await fetchAllRows(() => ctx.crm('email_message').select(columns).eq('routing_status', 'SKIPPED').eq('routing_method', NO_CUSTOMER_DOMAIN)),
    ],
    routeMessage: async (row) => {
      const addresses = extractAddresses(`${row.sender || ''} ${row.recipients || ''}`)
      // The replay lacks original participant display names. Preserve the
      // entire stored row when its addresses or existing assignment identify
      // this routing case, even if the original address was not retained.
      if (storedSharedDomain(ctx.sharedRoutingDomains, row) || sharedOwners.has(row.company_id)) return null
      return normalizeRoute(ctx, await routeEmail(ctx, { subject: row.subject || '', bodyText: row.body_preview || '', addresses, sender: row.sender, allowAi: ctx.env.CRM_REROUTE_AI === 'true' }))
    },
    updateRow: async (row, route) =>
      must(await buildRerouteWrite(ctx.crm('email_message').update({
        ...routeColumns({ ...route, suggestion: null }),
        ...suggestionChange(row, route.suggestion, route.retailer),
      }), row)).length,
    suggestRow: async (row, change) => must(await buildRerouteWrite(ctx.crm('email_message').update(change), row)).length,
    refreshSummary: (id) => updateOpportunitySummary(ctx, id),
  })
}
