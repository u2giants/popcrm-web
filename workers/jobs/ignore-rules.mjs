import { fetchAllRows, must } from '../lib/database.mjs'
import { errorFields, log } from '../lib/log.mjs'
import { fetchIgnoreRules } from '../routing/match.mjs'
import { matchingSubjectRule, ruleTypeOf, storedSharedDomain } from '../routing/rules.mjs'
import { buildRerouteWrite } from './reroute.mjs'

export async function applyIgnoreRules(ctx) {
  // Read the rules first: with no SUBJECT rules nothing can match, so the
  // unrouted-email scan is skipped instead of competing for database time
  // (it timed out during database-wide load on 2026-11-18 with zero rules).
  const rules = await fetchIgnoreRules(ctx)
  if (!rules.some((r) => ruleTypeOf(r) === 'SUBJECT')) {
    log('info', 'apply_ignore_rules_done', {
      skipped: 0, rules: 0, changedUnderneath: 0, failed: 0, message: 'apply-ignore-rules: 0 emails skipped by 0 rules (no subject rules)',
    })
    return
  }
  const emails = await fetchAllRows(() => ctx.crm('email_message')
    .select('id,subject,sender,recipients,body_preview,company_id,routing_status,routing_method').eq('routing_status', 'UNROUTED').is('company_id', null))
  let skipped = 0
  let changedUnderneath = 0
  let failed = 0
  const counts = new Map()
  for (const email of emails) {
    if (email.routing_method === 'MANUAL' || storedSharedDomain(ctx.sharedRoutingDomains, email)) continue
    const rule = matchingSubjectRule(rules, email.subject)
    if (!rule) continue
    try {
      const written = must(await buildRerouteWrite(ctx.crm('email_message')
        .update({ routing_status: 'SKIPPED', routing_method: 'AUTO_SKIP' }), email))
      if (!written.length) {
        changedUnderneath += 1
        continue
      }
      counts.set(rule.id, (counts.get(rule.id) || 0) + 1)
      skipped += 1
    } catch (error) {
      failed += 1
      log('warn', 'ignore_rule_email_not_skipped', { emailId: email.id, ...errorFields(error) })
    }
  }
  for (const rule of rules) {
    const count = counts.get(rule.id) || 0
    if (!count) continue
    try {
      // Atomic database-side increment (crm.increment_ignore_rule_emails_skipped,
      // shared-db 20261223010104): the old read-modify-write lost counts when
      // two worker passes overlapped (#69, fix_bugs.md item F).
      must(await ctx.sb.schema('crm').rpc('increment_ignore_rule_emails_skipped', { p_rule_id: rule.id, p_n: count }))
    } catch (error) {
      failed += 1
      log('warn', 'ignore_rule_counter_not_updated', { ruleId: rule.id, ...errorFields(error) })
    }
  }
  log('info', 'apply_ignore_rules_done', {
    skipped, rules: counts.size, changedUnderneath, failed,
    message: `apply-ignore-rules: ${skipped} emails skipped by ${counts.size} rules, ${changedUnderneath} changed underneath${failed ? `, ${failed} failed` : ''}`,
  })
  if (failed) throw new Error(`apply-ignore-rules: ${failed} updates failed`)
}
