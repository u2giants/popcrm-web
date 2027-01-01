import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createWorkerBoundaries,
  extractAddresses,
  isValidFirefliesSignature,
  mayReroute,
  normalizeFirefliesWebhookPayload,
  routingImproves,
  resolveSupabaseKeys,
  validateCommandEnvironment,
} from './lib/worker-foundation.mjs'
import { buildRerouteWrite, runReroute } from './jobs/reroute.mjs'
import { loadEnvironmentFile } from './runtime.mjs'
import { main } from './crm-worker-supabase.mjs'
import { createFakeSupabase } from './lib/fake-supabase.mjs'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('worker module startup', () => {
  it('imports without reading env files, creating clients, fetching, or dispatching', async () => {
    vi.resetModules()
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const timerSpy = vi.spyOn(globalThis, 'setInterval')
    const previousEnvFile = process.env.POPPIM_ENV_FILE
    process.env.POPPIM_ENV_FILE = '/this/import-must-not-read.env'
    try {
      await import('./crm-worker-supabase.mjs')
    } finally {
      if (previousEnvFile === undefined) delete process.env.POPPIM_ENV_FILE
      else process.env.POPPIM_ENV_FILE = previousEnvFile
    }
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(timerSpy).not.toHaveBeenCalled()
  })
})

describe('worker settings file', () => {
  function withSettingsFile(contents, useFile) {
    const dir = mkdtempSync(join(tmpdir(), 'crm-worker-settings-'))
    const file = join(dir, 'settings.env')
    try {
      if (contents !== undefined) writeFileSync(file, contents)
      useFile(file)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  it('keeps a hash inside quotes', () => {
    withSettingsFile('SETTING="one#two" # comment\n', (file) => {
      const env = { CRM_WORKER_ENV_FILE: file, POPPIM_ENV_FILE: `${file}.missing` }
      loadEnvironmentFile(env)
      expect(env.SETTING).toBe('one#two')
    })
  })

  it('keeps an equals sign in a value', () => {
    withSettingsFile('SETTING=one=two\n', (file) => {
      const env = { POPPIM_ENV_FILE: file }
      loadEnvironmentFile(env)
      expect(env.SETTING).toBe('one=two')
    })
  })

  it('reads Windows line endings', () => {
    withSettingsFile('FIRST=one\r\nSECOND=two\r\n', (file) => {
      const env = { CRM_WORKER_ENV_FILE: file }
      loadEnvironmentFile(env)
      expect(env).toMatchObject({ FIRST: 'one', SECOND: 'two' })
    })
  })

  it('does not replace an existing value', () => {
    withSettingsFile('SETTING=from-file\nEMPTY=from-file\n', (file) => {
      const env = { CRM_WORKER_ENV_FILE: file, SETTING: 'existing', EMPTY: '' }
      loadEnvironmentFile(env)
      expect(env).toMatchObject({ SETTING: 'existing', EMPTY: '' })
    })
  })

  it('names the missing file', () => {
    withSettingsFile(undefined, (file) => {
      expect(() => loadEnvironmentFile({ CRM_WORKER_ENV_FILE: file })).toThrow(file)
    })
  })
})

describe('worker pure helpers', () => {
  it('preserves routing improvement priority and customer replacement behavior', () => {
    expect(routingImproves('UNROUTED', { routing_status: 'COMPANY_ONLY', retailer: 'a' }, null)).toBe(true)
    expect(routingImproves('COMPANY_DEPT', { routing_status: 'COMPANY_ONLY', retailer: 'a' }, 'b')).toBe(false)
    expect(routingImproves('COMPANY_ONLY', { routing_status: 'COMPANY_ONLY', retailer: 'b' }, 'a')).toBe(true)
    expect(routingImproves('ROUTED', { routing_status: 'ROUTED', retailer: 'a' }, 'a')).toBe(false)
  })

  it('never changes a manually assigned route', () => {
    const manualRow = { routing_status: 'COMPANY_ONLY', routing_method: 'MANUAL', company_id: 'customer-a' }
    // Manual row + different company -> false, even as a status upgrade.
    expect(mayReroute(manualRow, { routing_status: 'COMPANY_ONLY', retailer: 'customer-b' })).toBe(false)
    expect(mayReroute(manualRow, { routing_status: 'COMPANY_DEPT', retailer: 'customer-b', department: 'department-1' })).toBe(false)
    expect(mayReroute(manualRow, { routing_status: 'ROUTED', retailer: 'customer-b', opportunity: 'opportunity-1' })).toBe(false)
    // The job may not strip a manually assigned company either.
    expect(mayReroute(manualRow, { routing_status: 'COMPANY_ONLY', retailer: null })).toBe(false)
    expect(mayReroute(manualRow, { routing_status: 'COMPANY_DEPT', retailer: 'customer-a', department: 'department-1' })).toBe(false)
    expect(mayReroute(manualRow, { routing_status: 'ROUTED', retailer: 'customer-a', opportunity: 'opportunity-1' })).toBe(false)
    // Same company with nothing new to add stays untouched.
    expect(mayReroute(manualRow, { routing_status: 'COMPANY_ONLY', retailer: 'customer-a' })).toBe(false)
    // A company a person manually cleared is not silently reassigned.
    const clearedRow = { routing_status: 'UNROUTED', routing_method: 'MANUAL', company_id: null }
    expect(mayReroute(clearedRow, { routing_status: 'COMPANY_ONLY', retailer: 'customer-b' })).toBe(false)
    // Automatic rows keep the replace-on-same-priority behavior.
    const automaticRow = { routing_status: 'COMPANY_ONLY', routing_method: 'EMAIL_DOMAIN', company_id: 'customer-a' }
    expect(mayReroute(automaticRow, { routing_status: 'COMPANY_ONLY', retailer: 'customer-b' })).toBe(true)
  })

  it('leaves a customer chosen in the email side panel alone (issue #100)', () => {
    // The row as the panel saves it: customer changed, lower levels cleared.
    const panelRow = {
      routing_status: 'COMPANY_ONLY', routing_method: 'MANUAL',
      company_id: 'customer-b', department_id: null, opportunity_id: null,
    }
    expect(mayReroute(panelRow, { routing_status: 'COMPANY_ONLY', routing_method: 'EMAIL_DOMAIN', retailer: 'customer-a' })).toBe(false)
    expect(mayReroute(panelRow, { routing_status: 'COMPANY_DEPT', routing_method: 'EMAIL_DOMAIN', retailer: 'customer-a', department: 'department-1' })).toBe(false)
  })

  it('extracts lowercased addresses', () => {
    expect(extractAddresses('One@Example.com, ONE@example.com; two+tag@Sub.Example.com')).toEqual([
      'one@example.com',
      'one@example.com',
      'two+tag@sub.example.com',
    ])
  })
})

// A PostgREST-shaped stand-in for the supabase-js query chain the reroute
// write builds: records the chain and resolves like a real await would.
function fakeEmailTable(writeResult) {
  const recorded = { patch: null, filters: [], selected: null }
  const chain = {
    eq(column, value) { recorded.filters.push(['eq', column, value]); return chain },
    is(column, value) { recorded.filters.push(['is', column, value]); return chain },
    select(columns) { recorded.selected = columns; return chain },
    then(onFulfilled, onRejected) {
      return Promise.resolve({ data: writeResult, error: null }).then(onFulfilled, onRejected)
    },
  }
  return {
    recorded,
    update(patch) { recorded.patch = patch; return chain },
  }
}

// The same unwrap the worker's reroute wiring applies to the write result.
async function updateRowThrough(table, row, patch) {
  const { data, error } = await buildRerouteWrite(table.update(patch), row)
  if (error) throw new Error(error.message)
  return data.length
}

// Sorts what a job logs into information and trouble, without the format.
const record = (logs, warnings = []) => (level, event, fields) => {
  (level === 'info' ? logs : warnings).push({ event, ...fields })
}

describe('reroute compare-and-set writes', () => {
  const staleRow = {
    id: 'email-1',
    subject: 'Spring line review',
    body_preview: '',
    sender: 'buyer@customer-a.example',
    recipients: '',
    routing_status: 'COMPANY_ONLY',
    routing_method: 'EMAIL_DOMAIN',
    company_id: 'customer-a',
  }
  const improvingRoute = {
    routing_status: 'COMPANY_DEPT',
    routing_method: 'EMAIL_DOMAIN',
    retailer: 'customer-a',
    department: 'department-1',
  }

  it('does not overwrite a row changed between read and write, and counts it separately', async () => {
    // The compare-and-set matched nothing: someone edited the row mid-run.
    const table = fakeEmailTable([])
    const logs = []
    const result = await runReroute({
      fetchRows: () => [staleRow],
      routeMessage: () => improvingRoute,
      updateRow: (row) => updateRowThrough(table, row, { routing_status: improvingRoute.routing_status }),
      log: record(logs),
    })
    expect(result).toEqual({ evaluated: 1, updated: 0, changedUnderneath: 1, failed: 0 })
    expect(table.recorded.patch).toEqual({ routing_status: 'COMPANY_DEPT' })
    // The write is gated on what was read, not just the row id.
    expect(table.recorded.filters).toEqual([
      ['eq', 'id', 'email-1'],
      ['eq', 'routing_status', 'COMPANY_ONLY'],
      ['eq', 'routing_method', 'EMAIL_DOMAIN'],
      ['eq', 'company_id', 'customer-a'],
    ])
    expect(table.recorded.selected).toBe('id')
    expect(logs.at(-1)).toEqual({
      event: 'reroute_done', evaluated: 1, improved: 0, changedUnderneath: 1, failed: 0,
      message: 'reroute: 1 messages evaluated, 0 improved, 1 changed underneath',
    })
  })

  it('counts a matched write as improved', async () => {
    const table = fakeEmailTable([{ id: 'email-1' }])
    const logs = []
    const result = await runReroute({
      fetchRows: () => [staleRow],
      routeMessage: () => improvingRoute,
      updateRow: (row) => updateRowThrough(table, row, { routing_status: improvingRoute.routing_status }),
      log: record(logs),
    })
    expect(result).toEqual({ evaluated: 1, updated: 1, changedUnderneath: 0, failed: 0 })
    expect(logs.at(-1).message).toBe('reroute: 1 messages evaluated, 1 improved, 0 changed underneath')
  })

  it('rejects a concurrent manual assignment with the same status and Customer', async () => {
    const manual = { ...staleRow, routing_method: 'MANUAL' }
    const fake = createFakeSupabase({ tables: { 'crm.email_message': [manual] } })
    const table = fake.schema('crm').from('email_message')
    const written = await updateRowThrough(table, staleRow, { department_id: 'department-1' })
    expect(written).toBe(0)
    expect(fake.rows.get('crm.email_message')).toEqual([manual])
  })

  it('gates a row without a company on company_id being null', async () => {
    const row = { ...staleRow, routing_status: 'UNROUTED', company_id: null }
    const table = fakeEmailTable([])
    await runReroute({
      fetchRows: () => [row],
      routeMessage: () => ({ routing_status: 'COMPANY_ONLY', routing_method: 'EMAIL_DOMAIN', retailer: 'customer-a' }),
      updateRow: (current) => updateRowThrough(table, current, {}),
      log: () => {},
    })
    expect(table.recorded.filters).toEqual([
      ['eq', 'id', 'email-1'],
      ['eq', 'routing_status', 'UNROUTED'],
      ['eq', 'routing_method', 'EMAIL_DOMAIN'],
      ['is', 'company_id', null],
    ])
  })

  it('does not evaluate or write a manual row', async () => {
    const updateRow = vi.fn()
    const routeMessage = vi.fn()
    const result = await runReroute({
      fetchRows: () => [{ ...staleRow, routing_method: 'MANUAL' }],
      routeMessage,
      updateRow,
      log: () => {},
    })
    expect(routeMessage).not.toHaveBeenCalled()
    expect(updateRow).not.toHaveBeenCalled()
    expect(result).toEqual({ evaluated: 1, updated: 0, changedUnderneath: 0, failed: 0 })
  })

  it('finishes the remaining rows, then fails the run when a write fails', async () => {
    const warnings = []
    const logs = []
    await expect(runReroute({
      fetchRows: () => [staleRow, { ...staleRow, id: 'email-2' }],
      routeMessage: () => improvingRoute,
      updateRow: async (row) => {
        if (row.id === 'email-1') throw new Error('row violates a policy')
        return 1
      },
      log: record(logs, warnings),
    })).rejects.toThrow('reroute: 1 of 2 messages failed')
    expect(warnings).toEqual([{ event: 'reroute_message_failed', emailId: 'email-1', name: 'Error', reason: 'row violates a policy' }])
    expect(logs.at(-1).message).toBe('reroute: 2 messages evaluated, 1 improved, 0 changed underneath, 1 failed')
  })

  // Runs the loop over `count` rows; routing the nth row (from 1) fails where fails(n).
  async function runWithFailures(count, fails) {
    const seen = []
    const logs = []
    const warnings = []
    const refreshSummary = vi.fn()
    const outcome = await runReroute({
      fetchRows: () => Array.from({ length: count }, (_, index) => ({ ...staleRow, id: `email-${index + 1}` })),
      routeMessage: async (row) => {
        seen.push(row.id)
        if (fails(seen.length)) throw new Error('read timed out')
        return { ...improvingRoute, opportunity: 'program-1' }
      },
      updateRow: async () => 1,
      refreshSummary,
      log: record(logs, warnings),
    }).catch((error) => error)
    return { outcome, seen, logs, warnings, refreshSummary }
  }

  it('continues after one message cannot be evaluated', async () => {
    const run = await runWithFailures(2, (n) => n === 1)
    expect(run.seen).toEqual(['email-1', 'email-2'])
    expect(run.outcome.message).toBe('reroute: 1 of 2 messages failed')
    // The id and the reason only: no subject, no address.
    expect(run.warnings).toEqual([{ event: 'reroute_message_failed', emailId: 'email-1', name: 'Error', reason: 'read timed out' }])
    expect(run.logs.map((line) => line.message)).toEqual(['reroute: 2 messages evaluated, 1 improved, 0 changed underneath, 1 failed'])
  })

  it('logs progress even when the 500th message fails', async () => {
    const run = await runWithFailures(501, (n) => n === 500)
    expect(run.logs[0]).toEqual({ event: 'reroute_progress', evaluated: 500, total: 501, improved: 499 })
  })

  it('stops after 25 failures in a row', async () => {
    const run = await runWithFailures(100, (n) => n > 1)
    expect(run.seen).toHaveLength(26)
    expect(run.outcome.message).toBe('reroute: stopped after 25 failures in a row, 26 of 100 messages evaluated')
    expect(run.outcome.cause.message).toBe('read timed out')
    // email-1 improved a program, but a stopped run makes no further calls.
    expect(run.refreshSummary).not.toHaveBeenCalled()
  })

  it('a success resets the failure streak', async () => {
    const run = await runWithFailures(49, (n) => n !== 25)
    expect(run.seen).toHaveLength(49)
    expect(run.outcome.message).toBe('reroute: 48 of 49 messages failed')
  })

  it('refreshes summaries even when a row failed', async () => {
    const refreshSummary = vi.fn()
    await expect(runReroute({
      fetchRows: () => ['email-1', 'email-2', 'email-3'].map((id) => ({ ...staleRow, id })),
      routeMessage: () => ({ ...improvingRoute, opportunity: 'program-1' }),
      updateRow: async (row) => {
        if (row.id === 'email-1') throw new Error('row violates a policy')
        return 1
      },
      refreshSummary,
      log: () => {},
    })).rejects.toThrow('reroute: 1 of 3 messages failed')
    // Once per program, not once per message.
    expect(refreshSummary.mock.calls).toEqual([['program-1']])
  })

  it('one failed summary does not hide the others', async () => {
    const refreshed = []
    const warnings = []
    // The message failure stays the reported one.
    await expect(runReroute({
      fetchRows: () => ['email-1', 'email-2', 'email-3'].map((id) => ({ ...staleRow, id })),
      routeMessage: (row) => ({ ...improvingRoute, opportunity: `program-${row.id}` }),
      updateRow: async (row) => {
        if (row.id === 'email-1') throw new Error('row violates a policy')
        return 1
      },
      refreshSummary: async (programId) => {
        refreshed.push(programId)
        if (programId === 'program-email-2') throw new Error('summary refused')
      },
      log: record([], warnings),
    })).rejects.toThrow('reroute: 1 of 3 messages failed')
    expect(refreshed).toEqual(['program-email-2', 'program-email-3'])
    expect(warnings).toEqual([
      { event: 'reroute_message_failed', emailId: 'email-1', name: 'Error', reason: 'row violates a policy' },
      { event: 'summary_skipped', opportunityId: 'program-email-2', name: 'Error', reason: 'summary refused' },
    ])
  })

  // Runs the real job over two messages of a known customer domain that has no
  // customer yet, so each message reads its own subject history. The first
  // query that `failOn` picks fails.
  async function runJobWithFailure(failOn) {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    const message = (id) => ({
      ...staleRow,
      id,
      subject: `Spring line ${id}`,
      sender: 'buyer@classified.example',
      routing_status: 'UNROUTED',
      routing_method: null,
      company_id: null,
    })
    const fake = createFakeSupabase({
      tables: {
        'crm.email_message': [message('email-1'), message('email-2')],
        'crm.ingested_domain': [{ id: 'domain-1', domain: 'classified.example', status: 'ACTIVE_CUSTOMER' }],
      },
    })
    let injected = false
    const failOnce = (schema, table, step) => {
      if (injected || !failOn(table, step)) return
      injected = true
      fake.failNext(schema, table, 'injected failure')
    }
    const supabaseClient = {
      schema(name) {
        const api = fake.schema(name)
        return {
          ...api,
          from(table) {
            const chain = api.from(table)
            const { ilike } = chain
            chain.ilike = (...args) => {
              failOnce(name, table, 'ilike')
              return ilike(...args)
            }
            failOnce(name, table, 'from')
            return chain
          },
        }
      },
    }
    const env = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'test-only-service-key' }
    const error = await main(['node', 'worker', 'reroute'], env, { supabaseClient }).catch((caught) => caught)
    const historyReads = fake.calls.filter((call) => call.filters.some(([kind]) => kind === 'ilike')).length
    return { error, historyReads, skipped: logSpy.mock.calls.map(([line]) => JSON.parse(line)).filter((line) => line.event === 'reroute_message_failed') }
  }

  it('stops the job when a shared lookup table cannot be loaded', async () => {
    const run = await runJobWithFailure((table) => table === 'opportunity')
    expect(run.error.message).toBe('injected failure')
    expect(run.historyReads).toBe(1)
    expect(run.skipped).toEqual([])
  })

  it('skips only the message whose own read failed', async () => {
    const run = await runJobWithFailure((table, step) => table === 'email_message' && step === 'ilike')
    expect(run.error.message).toBe('reroute: 1 of 2 messages failed')
    expect(run.historyReads).toBe(2)
    expect(run.skipped).toEqual([expect.objectContaining({ level: 'warn', job: 'reroute', emailId: 'email-1', reason: 'injected failure' })])
  })
})

describe('Fireflies signature validation', () => {
  it('accepts the supported sha256-prefixed signature for the correct body', async () => {
    const body = '{"meetingId":"meeting-1"}'
    const secret = 'test-only-signing-secret'
    const digest = createHmac('sha256', secret).update(body).digest('hex')
    await expect(isValidFirefliesSignature(body, `sha256=${digest}`, secret)).resolves.toBe(true)
  })

  it('accepts the supported plain-hex signature for the correct body', async () => {
    const body = '{"meetingId":"meeting-1"}'
    const secret = 'test-only-signing-secret'
    const digest = createHmac('sha256', secret).update(body).digest('hex')
    await expect(isValidFirefliesSignature(body, digest, secret)).resolves.toBe(true)
  })

  it('rejects a signature for a modified body', async () => {
    const body = '{"meetingId":"meeting-1"}'
    const secret = 'test-only-signing-secret'
    const digest = createHmac('sha256', secret).update(body).digest('hex')
    await expect(isValidFirefliesSignature(`${body} `, digest, secret)).resolves.toBe(false)
  })

  it('rejects a signature generated with the wrong secret', async () => {
    const body = '{"meetingId":"meeting-1"}'
    const digest = createHmac('sha256', 'wrong-test-secret').update(body).digest('hex')
    await expect(isValidFirefliesSignature(body, digest, 'correct-test-secret')).resolves.toBe(false)
  })

  it('rejects a missing signature', async () => {
    await expect(isValidFirefliesSignature('{}', undefined, 'test-only-signing-secret')).resolves.toBe(false)
  })

  it.each([
    'wrong',
    'sha256=xyz',
    'sha1=0000000000000000000000000000000000000000000000000000000000000000',
    'sha256=000000000000000000000000000000000000000000000000000000000000000',
    '00000000000000000000000000000000000000000000000000000000000000000',
  ])('rejects malformed signature %s', async (signature) => {
    await expect(isValidFirefliesSignature('{}', signature, 'test-only-signing-secret')).resolves.toBe(false)
  })

  it.each([undefined, '', '   '])('fails closed when the secret is %s', async (secret) => {
    const digest = createHmac('sha256', 'any-secret').update('{}').digest('hex')
    await expect(isValidFirefliesSignature('{}', digest, secret)).resolves.toBe(false)
  })
})

describe('Fireflies webhook payload normalization', () => {
  it('normalizes a Webhooks V2 meeting.transcribed event', () => {
    expect(normalizeFirefliesWebhookPayload({
      event: 'meeting.transcribed',
      meeting_id: 'meeting-v2',
      timestamp: '2026-07-27T12:00:00Z',
    })).toEqual({
      meetingId: 'meeting-v2',
      event: 'meeting.transcribed',
      version: 'v2',
    })
  })

  it('acknowledges but does not ingest other V2 events', () => {
    expect(normalizeFirefliesWebhookPayload({
      event: 'meeting.summarized',
      meeting_id: 'meeting-v2',
      timestamp: '2026-07-27T12:01:00Z',
    })).toEqual({
      skipped: 'unsupported_event',
      event: 'meeting.summarized',
      version: 'v2',
    })
  })

  it('preserves legacy V1 meetingId and eventType payloads', () => {
    expect(normalizeFirefliesWebhookPayload({
      meetingId: 'meeting-v1',
      eventType: 'Transcription completed',
    })).toEqual({
      meetingId: 'meeting-v1',
      event: 'Transcription completed',
      version: 'v1',
      transcript: undefined,
    })
  })

  it('preserves the previously accepted snake-case legacy meeting id', () => {
    expect(normalizeFirefliesWebhookPayload({
      meeting_id: 'meeting-v1-snake-case',
    })).toEqual({
      meetingId: 'meeting-v1-snake-case',
      event: undefined,
      version: 'v1',
      transcript: undefined,
    })
  })

  it('preserves an embedded legacy transcript so ingestion does not refetch it', () => {
    const transcript = { id: 'meeting-v1', title: 'Legacy meeting' }
    expect(normalizeFirefliesWebhookPayload({ transcript })).toEqual({
      meetingId: 'meeting-v1',
      event: undefined,
      version: 'v1',
      transcript,
    })
  })

  it.each([
    null,
    [],
    {},
    { event: 'meeting.transcribed' },
    { event: 'meeting.transcribed', meeting_id: '   ' },
  ])('rejects malformed payload %#', (payload) => {
    expect(normalizeFirefliesWebhookPayload(payload)).toEqual({ error: 'invalid_payload' })
  })
})

describe('Fireflies command configuration', () => {
  const completeEnv = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: 'test-only-secret-key',
    FIREFLIES_WEBHOOK_SECRET: 'test-only-webhook-secret',
    FIREFLIES_API_KEY: 'test-only-fireflies-key',
    OPENROUTER_API_KEY: 'test-only-openrouter-key',
  }

  it.each([undefined, '', '   '])('rejects a %s webhook secret before server startup', async (secret) => {
    const env = { ...completeEnv, FIREFLIES_WEBHOOK_SECRET: secret }
    expect(() => validateCommandEnvironment('fireflies-server', env)).toThrow('FIREFLIES_WEBHOOK_SECRET is required')
    await expect(main(['node', 'worker', 'fireflies-server'], env)).rejects.toThrow('FIREFLIES_WEBHOOK_SECRET is required')
  })

  it.each([
    'SUPABASE_URL',
    'SUPABASE_SECRET_KEY',
    'FIREFLIES_API_KEY',
    'OPENROUTER_API_KEY',
  ])('requires %s for the enabled Fireflies server endpoints', (name) => {
    expect(() => validateCommandEnvironment('fireflies-server', { ...completeEnv, [name]: ' ' })).toThrow(`${name} is required`)
  })

  it('does not impose Fireflies-only configuration on other commands', () => {
    expect(() => validateCommandEnvironment('reroute', {
      SUPABASE_URL: completeEnv.SUPABASE_URL,
      SUPABASE_SECRET_KEY: completeEnv.SUPABASE_SECRET_KEY,
    })).not.toThrow()
  })
})

describe('Supabase key settings (#127)', () => {
  const oldStyleKey = (role) => `eyJ0ZXN0.${Buffer.from(JSON.stringify({ role })).toString('base64url')}.test-only`
  const thrownBy = (env) => {
    try {
      validateCommandEnvironment('reroute', { SUPABASE_URL: 'https://example.supabase.co', ...env })
    } catch (error) {
      return error.message
    }
    return null
  }

  it('uses the configured secret key and trims whitespace', () => {
    expect(resolveSupabaseKeys({ SUPABASE_SECRET_KEY: ' sb_secret_test-only ' }).serverKey)
      .toBe('sb_secret_test-only')
  })

  it.each([undefined, '', '   '])('names the missing key when the setting is %s', (value) => {
    expect(thrownBy({ SUPABASE_SECRET_KEY: value })).toBe('SUPABASE_SECRET_KEY is required')
  })

  it.each(['sb_publishable_test-only', oldStyleKey('anon')])('refuses a browser key in the server setting', (value) => {
    const message = thrownBy({ SUPABASE_SECRET_KEY: value })
    expect(message).toMatch(/^SUPABASE_SECRET_KEY holds a Supabase browser key/)
    expect(message).not.toContain(value)
  })

  it('uses the publishable key for user requests, and the server key until it is set', () => {
    const env = { SUPABASE_SECRET_KEY: 'sb_secret_test-only' }
    expect(resolveSupabaseKeys({ ...env, SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test-only' }).publishableKey)
      .toBe('sb_publishable_test-only')
    expect(resolveSupabaseKeys({ ...env, SUPABASE_PUBLISHABLE_KEY: ' ' }).publishableKey).toBe('sb_secret_test-only')
  })

  it.each(['sb_secret_test-only', oldStyleKey('service_role')])('refuses a server key as the publishable key', (value) => {
    const message = thrownBy({ SUPABASE_SECRET_KEY: 'sb_secret_test-only', SUPABASE_PUBLISHABLE_KEY: value })
    expect(message).toMatch(/^SUPABASE_PUBLISHABLE_KEY holds a Supabase server key/)
    expect(message).not.toContain(value)
  })
})

describe('summarize command configuration', () => {
  const baseEnv = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: 'test-only-service-key',
  }

  it.each([undefined, '', '   '])('rejects a %s OpenRouter key before the summarize job starts', (key) => {
    expect(() => validateCommandEnvironment('summarize', { ...baseEnv, OPENROUTER_API_KEY: key }))
      .toThrow('OPENROUTER_API_KEY is required')
  })

  it('accepts summarize once the key is set', () => {
    expect(() => validateCommandEnvironment('summarize', { ...baseEnv, OPENROUTER_API_KEY: 'test-only-openrouter-key' })).not.toThrow()
  })
})

describe('outlook-ingest command configuration', () => {
  const baseEnv = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: 'test-only-service-key',
  }

  it.each([undefined, '', '   '])('rejects a %s OUTLOOK_MAILBOXES before ingest starts', (value) => {
    expect(() => validateCommandEnvironment('outlook-ingest', { ...baseEnv, OUTLOOK_MAILBOXES: value }))
      .toThrow('OUTLOOK_MAILBOXES is required')
  })

  it('accepts outlook-ingest with the mailbox list set', () => {
    expect(() => validateCommandEnvironment('outlook-ingest', { ...baseEnv, OUTLOOK_MAILBOXES: 'mailbox@popcre.com' })).not.toThrow()
  })
})

describe('failed writes fail the run (#64)', () => {
  const baseEnv = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SECRET_KEY: 'test-only-service-key',
  }

  it('one failed reroute write rejects main (process exit code 1) and the log shows counts', async () => {
    const logs = []
    const logSpy = vi.spyOn(console, 'log').mockImplementation((line) => logs.push(JSON.parse(line)))
    const fake = createFakeSupabase({
      tables: {
        'crm.email_message': [{
          id: 'email-1',
          subject: 'Spring line review',
          body_preview: '',
          sender: 'buyer@customer-a.example',
          recipients: '',
          routing_status: 'UNROUTED',
          routing_method: null,
          company_id: null,
        }],
        'core.customer': [{
          id: 'customer-a',
          name: 'Customer A',
          domain: 'customer-a.example',
          routing_aliases: null,
          customer_status: 'ACTIVE_CUSTOMER',
        }],
      },
    })
    fake.failNext('crm', 'email_message', 'row violates a policy', { op: 'update' })
    await expect(main(['node', 'worker', 'reroute'], baseEnv, { supabaseClient: fake }))
      .rejects.toThrow('reroute: 1 of 1 messages failed')
    expect(logs).toContainEqual({ level: 'warn', job: 'reroute', event: 'reroute_message_failed', emailId: 'email-1', name: 'Error', reason: 'row violates a policy' })
    expect(logs.at(-1).message).toBe('reroute: 1 messages evaluated, 0 improved, 0 changed underneath, 1 failed')
    logSpy.mockRestore()
  })

  it('counts a failing opportunity summary, logs the upstream status code, and fails the run', async () => {
    const logs = []
    const logSpy = vi.spyOn(console, 'log').mockImplementation((line) => logs.push(JSON.parse(line)))
    const fake = createFakeSupabase({
      rpc: (name) => ({ data: name === 'get_app_ai_runtime_config' ? { provider_rules: [] } : null, error: null }),
      tables: {
        'crm.email_message': [{
          id: 'email-1',
          subject: 'Spring line review',
          sender: 'buyer@customer-a.example',
          received_at: '2026-11-19T00:00:00Z',
          body_preview: '',
          routing_method: null,
          opportunity_id: 'opp-1',
        }],
        'crm.opportunity': [{
          id: 'opp-1',
          name: 'Program 1',
          stage: 'OPEN',
          company_id: null,
          department_id: null,
          production_po_number: null,
          sales_order_number: null,
          project_id: null,
        }],
        'crm.ai_model_config': [{ id: 'cfg-1', opportunity_summary_model: 'GEMINI_2_FLASH' }],
      },
    })
    const fetchImpl = vi.fn(async () => new Response('unavailable', { status: 503 }))
    await expect(main(['node', 'worker', 'summarize'], { ...baseEnv, OPENROUTER_API_KEY: 'test-only-openrouter-key' }, {
      supabaseClient: fake,
      fetch: fetchImpl,
    })).rejects.toThrow('summarize: 1/1 opportunities failed')
    expect(logs.some((line) => line.event === 'summary_failed' && line.reason.includes('HTTP 503'))).toBe(true)
    expect(logs.at(-1).message).toBe('summarize: 0/1 opportunities refreshed, 1 failed')
    logSpy.mockRestore()
  })
})

describe('injectable worker boundaries', () => {
  it('accepts explicit replacements without invoking real services', async () => {
    const mockFetch = vi.fn()
    const mockNow = vi.fn(() => 123)
    const mockLoadCursor = vi.fn(async () => 'cursor')
    const dependencies = createWorkerBoundaries({
      fetch: mockFetch,
      now: mockNow,
      graphCursorStore: { load: mockLoadCursor, save: vi.fn() },
    })
    expect(dependencies.fetch).toBe(mockFetch)
    expect(dependencies.now()).toBe(123)
    await expect(dependencies.graphCursorStore.load()).resolves.toBe('cursor')
    expect(mockFetch).not.toHaveBeenCalled()
  })
})
