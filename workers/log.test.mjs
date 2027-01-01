// Issue #138, step 5: every job writes one JSON object per line, and no line
// holds an address, a subject or a name. Everything private here is invented.
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { main } from './crm-worker-supabase.mjs'
import { createFakeSupabase } from './lib/fake-supabase.mjs'
import { errorFields, log, logCrash, setLogJob } from './lib/log.mjs'

const ENV = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'test-only-key' }
// Matches any part of the invented people, customers, subjects and patterns.
const PRIVATE = /@|jane|doe|acme|zebra|quilt/i
// What our own database functions raise: a sentence with an unquoted name.
const RAISED = 'customer Acme Stores is closed to Jane Doe'
const WITHHELD = { name: 'Error', code: 'P0001', reason: '[database message withheld]' }

let written
let stateDir
beforeEach(() => {
  written = []
  stateDir = mkdtempSync(join(tmpdir(), 'worker-log-'))
  for (const method of ['log', 'info', 'warn', 'error']) {
    vi.spyOn(console, method).mockImplementation((...parts) => { written.push({ method, parts }) })
  }
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(stateDir, { recursive: true, force: true })
})

/** Runs one command, checks every line it wrote, and returns the lines. */
async function run(command, fake, { env = {}, ...overrides } = {}) {
  const error = await main(['node', 'worker', command], { ...ENV, ...env }, { supabaseClient: fake, ...overrides })
    .then(() => null, (caught) => caught)
  if (error) logCrash(error)
  const lines = written.map(({ method, parts }) => {
    // One stream: the alert reader sees standard output only.
    expect(method).toBe('log')
    expect(parts).toHaveLength(1)
    expect(parts[0]).not.toMatch(/[\r\n]/)
    expect(parts[0]).not.toMatch(PRIVATE)
    return JSON.parse(parts[0])
  })
  for (const line of lines) {
    expect(Object.keys(line).slice(0, 3)).toEqual(['level', 'job', 'event'])
    expect(['info', 'warn', 'error']).toContain(line.level)
    expect(line.job).toBe(command)
    expect(line.event).toMatch(/^[a-z][a-z_-]+$/)
    // Only a browser report may carry this event: the alert email counts it.
    expect(line.event).not.toBe('client_error')
  }
  return { error, lines, events: lines.map((line) => line.event) }
}

const email = (id, fields = {}) => ({
  id, subject: `Zebra quilt ${id}`, body_preview: '', sender: 'jane.doe@acme.example', recipients: '',
  routing_status: 'UNROUTED', routing_method: null, company_id: null, ...fields,
})
const customer = (id, fields = {}) => ({
  id, name: `Acme Stores ${id}`, domain: 'acme.example', routing_aliases: null, customer_status: 'ACTIVE_CUSTOMER', ...fields,
})

/** One new message in jane's mailbox; doe's mailbox cannot be read. */
function runOutlook(fake, mailboxes, save) {
  const page = {
    value: [{ id: 'm-1', subject: 'Zebra quilt', body: { content: 'Dear Jane' }, from: { emailAddress: { address: 'jane.doe@acme.example' } } }],
    '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/delta',
  }
  return run('outlook-ingest', fake, {
    env: {
      AZURE_TENANT_ID: 'tenant',
      AZURE_CLIENT_ID: 'client',
      AZURE_CLIENT_SECRET: 'test-only-secret',
      OUTLOOK_MAILBOXES: mailboxes,
      OUTLOOK_QUARANTINE_FILE: join(stateDir, 'quarantine.json'),
    },
    fetch: async (url) => {
      if (String(url).includes('/oauth2/')) return new Response(JSON.stringify({ access_token: 'test-only-token' }))
      if (String(url).includes('/users/doe')) return new Response('doe@popcre.example not found', { status: 404 })
      return new Response(JSON.stringify(page))
    },
    graphCursorStore: { load: async () => null, save: async () => save },
  })
}

describe('no job writes anything private, and every line has the format', () => {
  it('outlook-ingest names a mailbox by its place in the list', async () => {
    const fake = createFakeSupabase({ tables: { 'core.customer': [customer('one', { so_patterns: 'Acme(' })] } })
    const { error, lines } = await runOutlook(fake, 'jane@popcre.example,doe@popcre.example', { advanced: true, version: 'v1' })
    expect(error.message).toBe('outlook-ingest: 1/2 mailboxes failed')
    expect(lines.find((line) => line.event === 'outlook_mailbox_done')).toMatchObject({
      level: 'info', mailbox: 1, mailboxes: 2, created: 1, fetched: 1, pages: 1,
      message: 'outlook-ingest: mailbox 1 of 2: 1 created, 0 duplicates, 0 tombstones, 0 gated, 0 quarantined, 1 fetched across 1 pages; cursor saved',
    })
    expect(lines.find((line) => line.event === 'outlook_mailbox_failed')).toMatchObject({
      level: 'error', mailbox: 2, mailboxes: 2, reason: 'Microsoft Graph mail delta failed: HTTP 404',
    })
    expect(lines.find((line) => line.event === 'order_pattern_invalid')).toMatchObject({ customerId: 'one', patternLine: 1 })
  })

  it('outlook-ingest quarantines a message without its address or subject', async () => {
    let last
    for (let attempt = 1; attempt <= 3; attempt++) {
      const fake = createFakeSupabase({})
      fake.failNext('crm', 'email_message', RAISED, { op: 'insert', code: 'P0001' })
      last = await runOutlook(fake, 'jane@popcre.example', { advanced: false })
    }
    expect(last.error).toBeNull()
    expect(last.lines).toContainEqual({
      level: 'warn', job: 'outlook-ingest', event: 'outlook_message_quarantined', mailbox: 1, mailboxes: 1,
      messageId: 'm-1', attempts: 3, ...WITHHELD,
    })
    expect(last.events).toContain('outlook_cursor_no_progress')
  })

  it('reroute', async () => {
    const fake = createFakeSupabase({
      tables: { 'crm.email_message': [email('email-1'), email('email-2')], 'core.customer': [customer('one')] },
    })
    fake.failNext('crm', 'email_message', RAISED, { op: 'update', code: 'P0001' })
    const { lines } = await run('reroute', fake)
    expect(lines).toContainEqual({ level: 'warn', job: 'reroute', event: 'reroute_message_failed', emailId: 'email-1', ...WITHHELD })
    expect(lines).toContainEqual({
      level: 'info', job: 'reroute', event: 'reroute_done', evaluated: 2, improved: 1, changedUnderneath: 0, failed: 1,
      message: 'reroute: 2 messages evaluated, 1 improved, 0 changed underneath, 1 failed',
    })
    expect(lines.at(-1)).toMatchObject({ level: 'error', event: 'job_failed', reason: 'reroute: 1 of 2 messages failed' })
  })

  it('reroute, when a shared table cannot be read', async () => {
    const fake = createFakeSupabase({ tables: { 'crm.email_message': [email('email-1')], 'core.customer': [customer('one')] } })
    fake.failNext('core', 'customer', RAISED, { code: 'P0001' })
    const { lines } = await run('reroute', fake)
    expect(lines.at(-1)).toMatchObject({ event: 'job_failed', code: 'P0001', reason: WITHHELD.reason })
  })

  it('contact-sync keeps the domain and drops the address and the customer names', async () => {
    const shared = { domain: 'shared.example' }
    const fake = createFakeSupabase({
      tables: {
        'crm.email_message': [email('email-1', { sender: 'jane.doe@shop.example', recipients: 'buyer@shared.example' })],
        'core.customer': [customer('one', { domain: 'shop.example' }), customer('two', shared), customer('three', shared)],
      },
    })
    fake.failNext('core', 'contact', 'Key (email)=(jane.doe@shop.example) already exists', { op: 'insert' })
    const { lines } = await run('contact-sync', fake)
    expect(lines).toContainEqual({
      level: 'error', job: 'contact-sync', event: 'contact_sync_address_failed', domain: 'shop.example',
      name: 'Error', reason: 'Key (email)=[text] already exists',
    })
    expect(lines).toContainEqual({
      level: 'warn', job: 'contact-sync', event: 'contact_sync_domain_ambiguous', domain: 'shared.example',
      customers: 2, customerIds: expect.arrayContaining(['two', 'three']),
    })
    expect(lines).toContainEqual({
      level: 'info', job: 'contact-sync', event: 'contact_sync_done', domainsRecorded: 0, contactsCreated: 0, evaluated: 2, failed: 1,
      message: 'contact-sync: 0 ingested domains recorded, 0 customer contacts created, 2 addresses evaluated, 1 failed',
    })
  })

  it('summarize', async () => {
    const fake = createFakeSupabase({
      rpc: (name) => ({ data: name === 'get_app_ai_runtime_config' ? { provider_rules: [] } : null, error: null }),
      tables: {
        'crm.email_message': [email('email-1', { opportunity_id: 'opp-1', received_at: '2026-11-19T00:00:00Z' })],
        'crm.opportunity': [{ id: 'opp-1', name: 'Zebra quilt', ai_state: null, updated_at: '2026-11-01T00:00:00Z' }],
        'crm.ai_model_config': [{ id: 'cfg-1', opportunity_summary_model: 'GEMINI_2_FLASH' }],
      },
    })
    const { lines } = await run('summarize', fake, {
      env: { OPENROUTER_API_KEY: 'test-only-openrouter-key' },
      fetch: async () => new Response('no summary for Jane Doe', { status: 503 }),
    })
    expect(lines).toContainEqual(expect.objectContaining({
      event: 'summary_failed', opportunityId: 'opp-1', reason: expect.stringContaining('HTTP 503'),
    }))
    expect(lines).toContainEqual({
      level: 'info', job: 'summarize', event: 'summarize_done', refreshed: 0, due: 1, failed: 1,
      message: 'summarize: 0/1 opportunities refreshed, 1 failed',
    })
  })

  it('writes the batch summary counters when no opportunities are due', async () => {
    const fake = createFakeSupabase({
      tables: { 'crm.ai_model_config': [{ id: 'config', opportunity_summary_model: 'GPT_6_LUNA' }] },
    })
    const fetch = vi.fn(async () => Response.json({ data: [], has_more: false }))
    const { error, lines } = await run('summarize', fake, {
      env: { OPENAI_API_KEY: 'test-only-key', OPENROUTER_API_KEY: 'test-only-key' }, fetch,
    })
    expect(error).toBeNull()
    expect(fetch).toHaveBeenCalledOnce()
    expect(lines.at(-1)).toEqual({
      level: 'info', job: 'summarize', event: 'summarize-batch', provider: 'openai-direct',
      model: 'gpt-6-luna', due: 0, applied: 0, failed: 0, submitted: 0, batchId: null, waitingOn: [],
    })
  })

  it('searches for missing meetings before rerouting', async () => {
    const fake = createFakeSupabase({
      tables: { 'public.admin_config': [{ key: 'CRM_MEETING_IMPORT', value: {
        people: [['test', ['example', 'invalid'].join('.')].join('@')], countAttended: false,
        importFrom: '2026-01-01T00:00:00Z', olderMeetings: 'none',
      } }] },
    })
    const fetch = vi.fn(async () => Response.json({ data: { transcripts: [] } }))
    const { error, lines } = await run('reroute', fake, { env: { FIREFLIES_API_KEY: 'test-only-key' }, fetch })
    expect(error).toBeNull()
    expect(fetch).toHaveBeenCalledOnce()
    expect(lines.slice(1).map((line) => line.event)).toEqual(['fireflies_meeting_search', 'reroute_done'])
    expect(lines[1]).toMatchObject({ listed: 0, saved: 0, notListed: 0, ownerUnknown: 0 })
  })

  it('apply-ignore-rules, and the Fireflies meetings it retries first', async () => {
    const meeting = { id: 'meeting-1', title: 'Zebra quilt', participants: ['Jane Doe <jane.doe@acme.example>'], summary: {} }
    const fake = createFakeSupabase({
      tables: {
        'crm.email_message': [email('email-1'), email('email-2')],
        'crm.ignore_rule': [{ id: 'rule-1', pattern: 'zebra', match_type: 'CONTAINS', rule_type: 'SUBJECT' }],
        'crm.fireflies_retry': [{
          meeting_id: 'meeting-1', attempts: 1, updated_at: '2026-11-01T00:00:00Z', payload: { meetingId: 'meeting-1', transcript: meeting },
        }],
      },
    })
    fake.failNext('crm', 'meeting_note', RAISED, { op: 'upsert', code: 'P0001' })
    fake.failNext('crm', 'fireflies_retry', RAISED, { op: 'update', code: 'P0001' })
    fake.failNext('crm', 'email_message', RAISED, { op: 'update', code: 'P0001' })
    const { lines, events } = await run('apply-ignore-rules', fake, { env: { FIREFLIES_API_KEY: 'test-only-fireflies-key' } })
    expect(events).toEqual(expect.arrayContaining(['fireflies_requeue_failed', 'ignore_rule_email_not_skipped']))
    expect(lines).toContainEqual(expect.objectContaining({
      event: 'fireflies_retry_drain', recovered: 0, requeued: 1, message: 'fireflies retry drain: 0 recovered, 1 requeued',
    }))
    expect(lines).toContainEqual(expect.objectContaining({
      event: 'apply_ignore_rules_done', skipped: 1, rules: 1, changedUnderneath: 0, failed: 1,
      message: 'apply-ignore-rules: 1 emails skipped by 1 rules, 0 changed underneath, 1 failed',
    }))
  })
})

describe('the log format', () => {
  it('removes an address that slips into any text', () => {
    setLogJob('reroute')
    log('warn', 'something', { count: 2, nested: { text: 'sent to jane.doe@acme.example twice' } })
    expect(written[0].parts[0])
      .toBe('{"level":"warn","job":"reroute","event":"something","count":2,"nested":{"text":"sent to [email] twice"}}')
  })

  it('accepts anything as an error', () => {
    expect(errorFields('no access to "Acme"')).toEqual({ name: 'Error', reason: 'no access to [text]' })
    expect(errorFields(undefined)).toEqual({ name: 'Error', reason: '[no message]' })
  })

  it('names the commit first, then the missing setting, and still fails the process', async () => {
    const commit = 'a'.repeat(40)
    const result = await new Promise((resolve) => {
      execFile(process.execPath, ['workers/crm-worker-supabase.mjs', 'help'], {
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, CRM_WORKER_COMMIT: commit },
      }, (error, stdout, stderr) => resolve({ code: error?.code, stdout, stderr }))
    })
    expect(result.code).toBe(1)
    expect(result.stderr).toBe('')
    const [first, last, ...rest] = result.stdout.trim().split('\n').map((line) => JSON.parse(line))
    expect(rest).toEqual([])
    expect(first).toEqual({ level: 'info', job: 'help', event: 'job_started', commit, message: `crm-worker help: commit ${commit}` })
    expect(last).toMatchObject({
      level: 'error', job: 'help', event: 'job_failed', at: expect.stringMatching(/^workers.*worker-foundation\.mjs:\d+$/),
    })
    expect(last.reason).toContain('SUPABASE_URL')
  })
})
