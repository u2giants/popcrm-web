import { afterEach, describe, expect, it, vi } from 'vitest'
import { addressRuleMatches, matchingAddressRule, ruleTypeOf } from './routing/rules.mjs'
import { applyIgnoreRules } from './jobs/ignore-rules.mjs'
import { createRuntime } from './runtime.mjs'
import { createFakeSupabase } from './lib/fake-supabase.mjs'

describe('not-customer address rules', () => {
  it('matches an exact email address without matching another address', () => {
    const rule = { rule_type: 'EMAIL_ADDRESS', pattern: 'alerts@example.com' }
    expect(addressRuleMatches(rule, ['Alerts@Example.com', 'buyer@customer.com'])).toBe(true)
    expect(addressRuleMatches(rule, ['other@example.com'])).toBe(false)
  })

  it('matches a whole domain and not a suffix lookalike', () => {
    const rule = { rule_type: 'DOMAIN', pattern: '@example.com' }
    expect(addressRuleMatches(rule, ['person@example.com'])).toBe(true)
    expect(addressRuleMatches(rule, ['person@notexample.com'])).toBe(false)
  })

  it('keeps legacy rules on subject matching', () => {
    expect(ruleTypeOf({ rule_type: null })).toBe('SUBJECT')
    expect(addressRuleMatches({ pattern: 'invoice' }, ['invoice@example.com'])).toBe(false)
  })

  it('never applies an address rule when a Customer domain is also present', () => {
    const rules = [{ rule_type: 'DOMAIN', pattern: 'mailer.example' }]
    expect(matchingAddressRule(rules, ['news@mailer.example'], true)).toBeNull()
    expect(matchingAddressRule(rules, ['news@mailer.example'], false)).toEqual(rules[0])
  })
})

describe('applyIgnoreRules skip counters (issue #69, fix_bugs item F)', () => {
  // The emails_skipped bump must be one atomic database-side rpc
  // (crm.increment_ignore_rule_emails_skipped, shared-db 20261223010104);
  // the old read-modify-write lost counts under overlapping worker runs.
  const ENV = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: 'test-only-service-key',
  }

  it('increments emails_skipped through the rpc, not an ignore_rule update', async () => {
    const fake = createFakeSupabase({
      tables: {
        'crm.ignore_rule': [
          { id: 'rule-1', pattern: 'invoice', match_type: 'CONTAINS', rule_type: 'SUBJECT' },
        ],
        'crm.email_message': [
          { id: 'e1', subject: 'Please send the invoice', routing_status: 'UNROUTED' },
          { id: 'e2', subject: 'Line review notes', routing_status: 'UNROUTED' },
          { id: 'e3', subject: 'Invoice follow up', routing_status: 'UNROUTED' },
        ],
      },
    })
    const ctx = createRuntime(ENV, { supabaseClient: fake })

    await applyIgnoreRules(ctx)

    const rpcCalls = fake.calls.filter((call) => call.op === 'rpc')
    expect(rpcCalls).toEqual([
      { schema: 'crm', table: null, op: 'rpc', fn: 'increment_ignore_rule_emails_skipped', params: { p_rule_id: 'rule-1', p_n: 2 } },
    ])
    // No read-modify-write against ignore_rule at all.
    expect(fake.calls.filter((call) => call.op === 'update' && call.table === 'ignore_rule')).toEqual([])
    const emails = fake.rows.get('crm.email_message')
    expect(emails.find((e) => e.id === 'e1').routing_status).toBe('SKIPPED')
    expect(emails.find((e) => e.id === 'e2').routing_status).toBe('UNROUTED')
    expect(emails.find((e) => e.id === 'e3').routing_status).toBe('SKIPPED')
  })
})

describe('applyIgnoreRules writes only what is still unfiled (issue #136)', () => {
  const ENV = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: 'test-only-service-key',
  }

  afterEach(() => vi.restoreAllMocks())

  // Runs the sweep over `emails` with one matching subject rule. `midRun` is
  // applied to email e1 after the job read its list and before its first write.
  async function sweep(emails, midRun) {
    const fake = createFakeSupabase({
      tables: {
        'crm.ignore_rule': [{ id: 'rule-1', pattern: 'invoice', match_type: 'CONTAINS', rule_type: 'SUBJECT' }],
        'crm.email_message': emails,
      },
    })
    let pending = midRun
    const client = {
      schema: (name) => {
        const schema = fake.schema(name)
        return {
          ...schema,
          from: (table) => {
            const chain = schema.from(table)
            const update = chain.update
            chain.update = (patch) => {
              if (table === 'email_message' && pending) {
                // Replace the row: the fake hands out live objects, and the
                // job must keep the old copy it read.
                const rows = fake.rows.get('crm.email_message')
                const index = rows.findIndex((row) => row.id === 'e1')
                rows[index] = { ...rows[index], ...pending }
                pending = null
              }
              return update(patch)
            }
            return chain
          },
        }
      },
    }
    const ctx = createRuntime(ENV, { supabaseClient: client })
    const lines = []
    vi.spyOn(console, 'log').mockImplementation((line) => { lines.push(JSON.parse(line)) })
    await applyIgnoreRules(ctx)
    return {
      emails: fake.rows.get('crm.email_message'),
      counted: fake.calls.filter((call) => call.op === 'rpc').map((call) => call.params.p_n),
      done: lines.find((line) => line.event === 'apply_ignore_rules_done'),
    }
  }

  const unrouted = (id, extra = {}) => ({
    id, subject: 'Invoice attached', company_id: null, routing_status: 'UNROUTED', routing_method: null, ...extra,
  })

  it('leaves an email that was filed during the run', async () => {
    const filed = { company_id: 'customer-a', routing_status: 'COMPANY_ONLY', routing_method: 'MANUAL' }
    const result = await sweep([unrouted('e1')], filed)
    expect(result.emails).toEqual([unrouted('e1', filed)])
    expect(result.counted).toEqual([])
  })

  it('leaves an email whose customer was set during the run while its status stayed Unrouted', async () => {
    const result = await sweep([unrouted('e1')], { company_id: 'customer-a' })
    expect(result.emails).toEqual([unrouted('e1', { company_id: 'customer-a' })])
    expect(result.counted).toEqual([])
  })

  it('leaves an Unrouted email that already had a customer when the job read it', async () => {
    const email = unrouted('e1', { company_id: 'customer-a' })
    const result = await sweep([email])
    expect(result.emails).toEqual([email])
    expect(result.counted).toEqual([])
  })

  it('does not count a row it did not change', async () => {
    const result = await sweep([unrouted('e1'), unrouted('e2')], { routing_status: 'SKIPPED', routing_method: 'AUTO_SKIP' })
    expect(result.counted).toEqual([1])
    // Changed meanwhile is neither a skip nor an error, but the log says so.
    expect(result.done).toMatchObject({ skipped: 1, changedUnderneath: 1, failed: 0 })
  })

  it('still skips an unchanged matching email', async () => {
    const result = await sweep([unrouted('e1')])
    expect(result.emails).toEqual([unrouted('e1', { routing_status: 'SKIPPED', routing_method: 'AUTO_SKIP' })])
    expect(result.counted).toEqual([1])
  })
})
