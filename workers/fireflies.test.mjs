import { EventEmitter, once } from 'node:events'
import { createServer } from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createWorkerHttpHandler, installShutdownHandlers, shutdownServer } from './server.mjs'
import { drainFirefliesRetries, handleFirefliesPayload, receiveFirefliesDelivery } from './fireflies.mjs'
import { createRuntime } from './runtime.mjs'
import { main } from './crm-worker-supabase.mjs'
import { createFakeSupabase as createEmptyFake } from './lib/fake-supabase.mjs'
import { MEETING_RULE_SETTING } from './lib/meeting-rule.mjs'

// Issue #68 step 3: one meeting note per Fireflies transcript (upsert on the
// unique index), participant addresses validated with the worker's own parser,
// every delivery saved in crm.fireflies_retry before the 202 (#129) and what is
// left there drained at the start of a later timer run. Everything runs against the injected fake
// client; no real environment is touched.

const ENV = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'test-only-service-key',
  FIREFLIES_API_KEY: 'test-only-fireflies-key',
  OPENAI_API_KEY: 'test-only-openai-key',
}

const MEETING = 'transcript-1'

// Whose meetings go in (#178): the organizer below is the listed person.
const RULE = {
  people: ['organizer@popcre.com'], countAttended: false, importFrom: '2025-01-01T00:00:00Z', olderMeetings: 'none',
}
const ruleRow = (over) => ({ key: MEETING_RULE_SETTING, value: { ...RULE, ...over } })
const createFakeSupabase = ({ tables = {} } = {}) => createEmptyFake({
  tables: { 'public.admin_config': [ruleRow()], ...tables },
})

// What Fireflies answers per meeting; webhookPayload adds the meeting it makes.
const upstream = new Map()
// What the AI answers when it judges a meeting. Each test starts with keep.
const KEEP = '{"kind":"customer_buyer_program","also":null,"customer":"yes","contract_terms":false,"licensor_forecast_or_introduction":false}'
const judge = vi.fn()
const firefliesFetch = async (url, init) => {
  if (!String(url).includes('fireflies')) {
    return new Response(JSON.stringify({ choices: [{ message: { content: judge(JSON.parse(init.body)) } }] }), { status: 200 })
  }
  const { transcriptId } = JSON.parse(init.body).variables
  const data = transcriptId
    ? { transcript: upstream.get(transcriptId) ?? null }
    : { transcripts: [...upstream.values()] }
  return new Response(JSON.stringify({ data }), { status: 200 })
}
beforeEach(() => {
  upstream.clear()
  judge.mockReset().mockReturnValue(KEEP)
})
const runtimeFor = (fake, env = ENV) => createRuntime(env, { supabaseClient: fake, fetch: firefliesFetch })

function webhookPayload(meetingId = MEETING, participants = ['Buyer One <buyer@acme.example>']) {
  const payload = {
    meetingId,
    transcript: {
      id: meetingId,
      title: 'Line review',
      date: 1765000000000,
      participants,
      organizer_email: 'organizer@popcre.com',
      summary: { action_items: ['follow up'], overview: 'Quarterly line review.' },
      sentences: [{ speaker_name: 'Sam', text: 'canvas '.repeat(200) }],
    },
  }
  upstream.set(meetingId, { ...payload.transcript, user: { email: 'organizer@popcre.com' } })
  return payload
}

function meetingNotes(fake) {
  return fake.rows.get('crm.meeting_note') ?? []
}

// After the ten minutes in which a saved row belongs to the service.
const later = () => Date.now() + 11 * 60_000

async function deliver(ctx, payload) {
  const { finished } = await receiveFirefliesDelivery(ctx, payload)
  await finished
}

function parkedRetries(fake) {
  return fake.rows.get('crm.fireflies_retry') ?? []
}

describe('Fireflies ingest dedupe (#68)', () => {
  it('two deliveries of one transcript processed together produce exactly one note', async () => {
    const fake = createFakeSupabase({})
    const ctx = runtimeFor(fake)

    const [first, second] = await Promise.all([
      handleFirefliesPayload(ctx, webhookPayload()),
      handleFirefliesPayload(ctx, webhookPayload()),
    ])

    const notes = meetingNotes(fake)
    expect(notes).toHaveLength(1)
    expect(notes[0].fireflies_transcript_id).toBe(MEETING)
    // Whichever delivery lost the race reports the honest duplicate outcome.
    expect([first, second].filter((r) => r.skipped === 'duplicate')).toHaveLength(1)
    expect([first, second].every((r) => r.success)).toBe(true)
  })

  it('refuses an upsert that no full unique index covers, as Postgres does', async () => {
    const fake = createFakeSupabase({})
    const row = { fireflies_transcript_id: MEETING, external_source: 'fireflies', external_id: MEETING }
    const upsert = (onConflict) => fake.schema('crm').from('meeting_note').upsert(row, { onConflict, ignoreDuplicates: true })

    expect((await upsert('fireflies_transcript_id')).error).toEqual({
      code: '42P10',
      message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification',
    })
    expect((await upsert('external_source,external_id')).error).toBeNull()
  })

  it('treats an older meeting that slips past the first lookup as a duplicate', async () => {
    // Older notes carry the transcript id but another external_id, so only the
    // partial transcript index stops the second note.
    const older = { id: 'older-note', fireflies_transcript_id: MEETING, external_source: 'legacy', external_id: 'legacy-1' }
    const fake = createFakeSupabase({})
    const schema = fake.schema
    fake.schema = (name) => {
      const client = schema(name)
      return {
        ...client,
        from: (table) => {
          const chain = client.from(table)
          if (table !== 'meeting_note') return chain
          const upsert = chain.upsert
          chain.upsert = (...args) => {
            fake.rows.set('crm.meeting_note', [older])
            return upsert(...args)
          }
          return chain
        },
      }
    }
    const ctx = runtimeFor(fake)

    expect(await handleFirefliesPayload(ctx, webhookPayload())).toEqual({
      success: true, meetingId: MEETING, noteIds: ['older-note'], skipped: 'duplicate',
    })
    expect(meetingNotes(fake)).toEqual([older])
  })

  it('ignores malformed participant addresses instead of failing the meeting', async () => {
    const fake = createFakeSupabase({})
    const ctx = runtimeFor(fake)

    const result = await handleFirefliesPayload(
      ctx,
      webhookPayload(MEETING, [
        'Buyer One <buyer@acme.example>',
        'Broken Token With No Address',
        'truncated@nodot',
        'Weird Two <weird@acme.example trailing junk>',
      ]),
    )

    expect(result.success).toBe(true)
    const notes = meetingNotes(fake)
    expect(notes).toHaveLength(1)
    expect(notes[0].participants).toContain('buyer@acme.example')
    expect(notes[0].participants).not.toContain('truncated@nodot')
    expect(notes[0].participants).not.toContain('weird@acme.example')
  })
})

describe('Fireflies saved deliveries and drain (#68)', () => {
  it('keeps a failed meeting after the 202 and recovers it on a later timer run', async () => {
    const fake = createFakeSupabase({})
    const ctx = runtimeFor(fake)

    // The write fails after the webhook was already acknowledged...
    fake.failNext('crm', 'meeting_note', 'meeting_note write failed', { op: 'upsert' })
    await expect(deliver(ctx, webhookPayload())).rejects.toThrow('meeting_note write failed')

    const parked = parkedRetries(fake)
    expect(parked).toHaveLength(1)
    expect(parked[0].meeting_id).toBe(MEETING)
    expect(parked[0].last_error).toBe('meeting_note write failed')
    expect(parked[0].payload.transcript.id).toBe(MEETING)

    // ...and the drain at the start of the next timer run lands the note and
    // removes the parked copy.
    const drain = await drainFirefliesRetries(ctx, { now: later() })
    expect(drain).toEqual({ drained: 1, recovered: 1, requeued: 0 })
    expect(meetingNotes(fake)).toHaveLength(1)
    expect(parkedRetries(fake)).toHaveLength(0)
  })

  it('requeues a still-failing meeting with attempts+1 and last_error', async () => {
    const fake = createFakeSupabase({})
    const ctx = runtimeFor(fake)

    fake.failNext('crm', 'meeting_note', 'first failure', { op: 'upsert' })
    await expect(deliver(ctx, webhookPayload())).rejects.toThrow('first failure')

    fake.failNext('crm', 'meeting_note', 'still failing', { op: 'upsert' })
    const drain = await drainFirefliesRetries(ctx, { now: later() })

    expect(drain).toEqual({ drained: 1, recovered: 0, requeued: 1 })
    const parked = parkedRetries(fake)
    expect(parked).toHaveLength(1)
    expect(parked[0].attempts).toBe(1)
    expect(parked[0].last_error).toBe('still failing')
    expect(meetingNotes(fake)).toHaveLength(0)
  })

  it('drains parked retries at the start of a timer command', async () => {
    const fake = createFakeSupabase({
      tables: {
        'crm.fireflies_retry': [
          { meeting_id: MEETING, payload: webhookPayload(), attempts: 0, last_error: 'earlier failure' },
        ],
      },
    })
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      // apply-ignore-rules with zero rules exits immediately after its own
      // preamble; the drain must already have run.
      await main(['node', 'crm-worker-supabase.mjs', 'apply-ignore-rules'], ENV, { supabaseClient: fake, fetch: firefliesFetch })

      expect(meetingNotes(fake)).toHaveLength(1)
      expect(parkedRetries(fake)).toHaveLength(0)
    } finally {
      logSpy.mockRestore()
    }
  })
})

describe('Fireflies webhook saves before answering (#129)', () => {
  const servers = []
  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(servers.splice(0).map((server) => {
      server.closeAllConnections()
      return new Promise((resolve) => server.close(resolve))
    }))
  })

  async function start(ctx, deps = {}) {
    const work = []
    const log = vi.fn()
    const server = createServer(createWorkerHttpHandler(ctx, {
      bodyLimits: { opportunityChat: 65_536, fireflies: 1_048_576 },
      validateSignature: async () => true,
      trackWork: (promise) => work.push(promise),
      log,
      ...deps,
    }))
    servers.push(server)
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const url = `http://127.0.0.1:${server.address().port}/s/fireflies-webhook`
    const post = (payload) => fetch(url, {
      method: 'POST',
      headers: { 'x-hub-signature': 'test' },
      body: JSON.stringify(payload),
    })
    return { server, post, work, log }
  }

  function setup(tables = {}) {
    const fake = createFakeSupabase({ tables })
    return { fake, ctx: runtimeFor(fake) }
  }

  const never = () => new Promise(() => {})
  const receiveWith = (ctx, handle) => (payload) => receiveFirefliesDelivery(ctx, payload, { handle })

  it('saves the meeting before answering', async () => {
    const { fake, ctx } = setup()
    let rowsWhenProcessingStarted
    const { post } = await start(ctx, {
      processFireflies: receiveWith(ctx, () => {
        rowsWhenProcessingStarted = parkedRetries(fake).length
        return never()
      }),
    })

    const response = await post(webhookPayload())

    expect(response.status).toBe(202)
    expect(rowsWhenProcessingStarted).toBe(1)
    expect(parkedRetries(fake)[0]).toMatchObject({ meeting_id: MEETING, payload: webhookPayload() })
    expect(Date.parse(parkedRetries(fake)[0].updated_at)).toBeGreaterThan(Date.now() - 60_000)
  })

  it('does not answer while the save is still running', async () => {
    const { ctx } = setup()
    let saved
    const processFireflies = vi.fn(() => new Promise((resolve) => { saved = resolve }))
    const { post } = await start(ctx, { processFireflies })
    let answered = false
    const response = post(webhookPayload()).then((r) => { answered = true; return r })

    await vi.waitFor(() => expect(processFireflies).toHaveBeenCalledOnce())
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(answered).toBe(false)

    saved({ finished: Promise.resolve() })
    expect((await response).status).toBe(202)
  })

  it('answers 503 when it cannot save', async () => {
    const { fake, ctx } = setup()
    fake.failNext('crm', 'fireflies_retry', 'database unavailable', { op: 'upsert' })
    const { post, work, log } = await start(ctx)

    const response = await post(webhookPayload())

    expect(response.status).toBe(503)
    expect(work).toHaveLength(0)
    expect(meetingNotes(fake)).toHaveLength(0)
    expect(log).toHaveBeenCalledWith('error', 'fireflies_not_saved', { meetingId: MEETING, name: 'Error', reason: 'database unavailable' })
  })

  it('removes the saved copy after success', async () => {
    const { fake, ctx } = setup()
    const { post, work } = await start(ctx)

    expect((await post(webhookPayload())).status).toBe(202)
    await Promise.all(work)

    expect(meetingNotes(fake)).toHaveLength(1)
    expect(parkedRetries(fake)).toHaveLength(0)
  })

  it('keeps the saved copy when processing never finishes', async () => {
    const { fake, ctx } = setup()
    const { post } = await start(ctx, { processFireflies: receiveWith(ctx, never) })

    expect((await post(webhookPayload())).status).toBe(202)
    expect(parkedRetries(fake)).toHaveLength(1)

    // The service is gone; a later timer run lands the meeting.
    expect(await drainFirefliesRetries(ctx, { now: later() })).toEqual({ drained: 1, recovered: 1, requeued: 0 })
    expect(meetingNotes(fake)).toHaveLength(1)
    expect(parkedRetries(fake)).toHaveLength(0)
  })

  it('records why processing failed without logging meeting content', async () => {
    const { fake, ctx } = setup()
    const { post, work, log } = await start(ctx)
    fake.failNext('crm', 'meeting_note', 'write failed near Line review', { op: 'upsert' })

    expect((await post(webhookPayload())).status).toBe(202)
    await Promise.all(work)

    expect(parkedRetries(fake)[0].last_error).toBe('write failed near Line review')
    expect(log).toHaveBeenCalledOnce()
    expect(JSON.stringify(log.mock.calls)).toContain(MEETING)
    expect(JSON.stringify(log.mock.calls)).not.toContain('Line review')
  })

  it('two deliveries make one meeting', async () => {
    const { fake, ctx } = setup()
    const { post, work } = await start(ctx)

    const responses = await Promise.all([post(webhookPayload()), post(webhookPayload())])
    await Promise.all(work)

    expect(responses.map((r) => r.status)).toEqual([202, 202])
    expect(meetingNotes(fake)).toHaveLength(1)
    expect(parkedRetries(fake)).toHaveLength(0)
  })

  it('a redelivery keeps the attempt count', async () => {
    const { fake, ctx } = setup({
      'crm.fireflies_retry': [
        { meeting_id: MEETING, payload: {}, attempts: 3, last_error: 'earlier failure', updated_at: '2026-12-01T00:00:00.000Z' },
      ],
    })
    const { post } = await start(ctx, { processFireflies: receiveWith(ctx, never) })

    expect((await post(webhookPayload())).status).toBe(202)

    expect(parkedRetries(fake)).toHaveLength(1)
    expect(parkedRetries(fake)[0]).toMatchObject({ attempts: 3, payload: webhookPayload() })
  })

  it('does not save an unsigned webhook', async () => {
    const { fake, ctx } = setup()
    const { post } = await start(ctx, { validateSignature: async () => false })

    expect((await post(webhookPayload())).status).toBe(401)
    expect(fake.calls).toHaveLength(0)
  })

  it('does not save skipped events', async () => {
    const { fake, ctx } = setup()
    const { post } = await start(ctx)

    const response = await post({ event: 'meeting.summarized', meeting_id: MEETING })

    expect(response.status).toBe(200)
    expect(fake.calls).toHaveLength(0)
  })

  it('leaves a meeting that is still being processed', async () => {
    const { fake, ctx } = setup()
    await receiveFirefliesDelivery(ctx, webhookPayload(), { handle: never })

    expect(await drainFirefliesRetries(ctx)).toEqual({ drained: 0, recovered: 0, requeued: 0 })
    expect(meetingNotes(fake)).toHaveLength(0)
    expect(parkedRetries(fake)).toHaveLength(1)

    // The ten minutes are only for a first try: a row that was already retried
    // is due again after its own, shorter delay (#134).
    parkedRetries(fake)[0].attempts = 1
    expect(await drainFirefliesRetries(ctx, { now: Date.now() + 6 * 60_000 })).toEqual({ drained: 1, recovered: 1, requeued: 0 })
  })

  it('finishes work in progress before exit', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { fake, ctx } = setup()
    let release
    const gate = new Promise((resolve) => { release = resolve })
    const inFlight = new Set()
    const { server, post } = await start(ctx, {
      trackWork: (work) => { inFlight.add(work); void work.finally(() => inFlight.delete(work)) },
      processFireflies: receiveWith(ctx, async (payload) => { await gate; return handleFirefliesPayload(ctx, payload) }),
    })
    const proc = Object.assign(new EventEmitter(), { exit: vi.fn() })
    installShutdownHandlers({ server, inFlight, proc })
    expect((await post(webhookPayload())).status).toBe(202)

    const closed = once(server, 'close')
    proc.emit('SIGTERM', 'SIGTERM')
    proc.emit('SIGINT', 'SIGINT')
    await closed
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(proc.exit).not.toHaveBeenCalled()
    await expect(post(webhookPayload())).rejects.toThrow()

    release()
    await vi.waitFor(() => expect(proc.exit).toHaveBeenCalledWith(0))
    expect(proc.exit).toHaveBeenCalledOnce()
    expect(meetingNotes(fake)).toHaveLength(1)
    expect(parkedRetries(fake)).toHaveLength(0)
  })

  it('stops at the deadline and leaves the unfinished meeting saved', async () => {
    const { fake, ctx } = setup()
    const { server, post, work } = await start(ctx, { processFireflies: receiveWith(ctx, never) })
    expect((await post(webhookPayload())).status).toBe(202)

    expect(await shutdownServer({ server, inFlight: new Set(work), deadlineMs: 50 })).toBe(false)
    expect(parkedRetries(fake)).toHaveLength(1)
  })
})

describe('Fireflies retry order, delay and reporting (#134)', () => {
  const MINUTE = 60_000
  const NOW = Date.parse('2026-12-20T12:00:00.000Z')
  const minutesBefore = (minutes) => new Date(NOW - minutes * MINUTE).toISOString()
  // A meeting that always fails: its payload cannot be read.
  const saved = (id, minutesAgo, attempts = 0, payload = webhookPayload(id)) => (
    { meeting_id: id, payload, attempts, last_error: null, updated_at: minutesBefore(minutesAgo) }
  )
  const failing = (id, minutesAgo, attempts) => saved(id, minutesAgo, attempts, { unreadable: true })
  let logSpy
  beforeEach(() => { logSpy = vi.spyOn(console, 'log').mockImplementation(() => {}) })
  afterEach(() => vi.restoreAllMocks())

  function setup(rows) {
    const fake = createFakeSupabase({ tables: { 'crm.fireflies_retry': rows } })
    return { fake, ctx: runtimeFor(fake) }
  }
  const row = (fake, id) => parkedRetries(fake).find((r) => r.meeting_id === id)
  const logged = (event) => logSpy.mock.calls.map(([line]) => JSON.parse(line)).filter((line) => line.event === event)

  it('a failing batch does not block later meetings', async () => {
    const { fake, ctx } = setup([
      ...Array.from({ length: 10 }, (_, i) => failing(`bad-${i}`, 120 - i, 5)),
      saved('good', 60),
    ])

    expect(await drainFirefliesRetries(ctx, { now: NOW })).toEqual({ drained: 10, recovered: 0, requeued: 10 })
    expect(await drainFirefliesRetries(ctx, { now: NOW + 15 * MINUTE })).toEqual({ drained: 1, recovered: 1, requeued: 0 })

    expect(meetingNotes(fake).map((note) => note.fireflies_transcript_id)).toEqual(['good'])
    expect(parkedRetries(fake)).toHaveLength(10)
  })

  it('finds a due meeting behind more waiting ones than one batch', async () => {
    const { fake, ctx } = setup([
      ...Array.from({ length: 30 }, (_, i) => failing(`waiting-${i}`, 25, 9)),
      saved('good', 11),
    ])
    expect(await drainFirefliesRetries(ctx, { now: NOW })).toEqual({ drained: 1, recovered: 1, requeued: 0 })
    expect(meetingNotes(fake)).toHaveLength(1)
  })

  it('does not retry a row before it is due', async () => {
    const { fake, ctx } = setup([failing(MEETING, 60)])
    const drainedAfter = async (minutes) => (await drainFirefliesRetries(ctx, { now: NOW + minutes * MINUTE })).drained

    expect(await drainedAfter(0)).toBe(1)
    expect(Date.parse(row(fake, MEETING).updated_at)).toBeGreaterThanOrEqual(NOW)
    expect(await drainedAfter(4)).toBe(0)
    expect(await drainedAfter(6)).toBe(1)
    expect(await drainedAfter(15)).toBe(0)
    expect(await drainedAfter(17)).toBe(1)
    expect(row(fake, MEETING).attempts).toBe(3)
  })

  it('never waits longer than 30 minutes', async () => {
    const { fake, ctx } = setup([failing('due', 30, 500), failing('not-due', 29, 500)])
    expect((await drainFirefliesRetries(ctx, { now: NOW })).drained).toBe(1)
    expect(row(fake, 'due').attempts).toBe(501)
    expect(row(fake, 'not-due').attempts).toBe(500)
  })

  it('keeps an unreadable payload and moves on', async () => {
    const { fake, ctx } = setup([saved('unreadable', 90, 0, null), saved('good', 60)])
    expect(await drainFirefliesRetries(ctx, { now: NOW })).toEqual({ drained: 2, recovered: 1, requeued: 1 })
    expect(parkedRetries(fake)).toHaveLength(1)
    expect(row(fake, 'unreadable')).toMatchObject({ payload: null, attempts: 1, last_error: 'invalid_payload' })
  })

  it('records the try before it starts, so a try that kills the job cannot block the queue', async () => {
    const { fake, ctx } = setup([saved(MEETING, 60)])
    let duringTry
    const schema = fake.schema
    fake.schema = (name) => {
      const client = schema(name)
      return {
        ...client,
        from: (table) => {
          if (table === 'meeting_note') duringTry ??= { ...row(fake, MEETING) }
          return client.from(table)
        },
      }
    }
    await drainFirefliesRetries(ctx, { now: NOW })
    expect(duringTry.attempts).toBe(1)
    expect(Date.parse(duringTry.updated_at)).toBeGreaterThanOrEqual(NOW)
  })

  it('reports a meeting that keeps failing', async () => {
    const { fake, ctx } = setup([
      saved('stuck-1', 5, 20, { title: 'Line review' }), failing('stuck-2', 60, 31), failing('young', 60, 19),
    ])
    await drainFirefliesRetries(ctx, { now: NOW })

    const reports = logged('fireflies_retry_keeps_failing')
    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatchObject({ level: 'error', count: 2, meetingIds: ['stuck-1', 'stuck-2'] })
    expect(JSON.stringify(reports)).not.toContain('Line review')
    // Still kept, and still tried when due.
    expect(row(fake, 'stuck-1').attempts).toBe(20)
    expect(row(fake, 'stuck-2').attempts).toBe(32)
  })
})

describe('importing one meeting by id (#102)', () => {
  const env = { ...ENV, OPENROUTER_API_KEY: 'test-only-openrouter-key' }
  const importMeeting = (fake, fetch, ...args) =>
    main(['node', 'crm-worker-supabase.mjs', 'fireflies-import', ...args], env, { supabaseClient: fake, fetch })
  const answer = (body) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }))
  const found = () => {
    webhookPayload()
    return answer({ data: { transcript: upstream.get(MEETING) }, choices: [{ message: { content: KEEP } }] })
  }

  it('fetches the meeting, saves it once, and leaves it alone when repeated', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const fake = createFakeSupabase({})
      const fetch = found()
      await importMeeting(fake, fetch, MEETING)
      expect(JSON.parse(fetch.mock.calls[0][1].body).variables).toEqual({ transcriptId: MEETING })
      expect(meetingNotes(fake)).toHaveLength(1)
      expect(meetingNotes(fake)[0].fireflies_transcript_id).toBe(MEETING)
      expect(JSON.parse(logSpy.mock.lastCall[0])).toMatchObject({ event: 'fireflies_import_done', meetingId: MEETING, alreadySaved: false })

      const again = found()
      await importMeeting(fake, again, MEETING)
      expect(again).not.toHaveBeenCalled()
      expect(meetingNotes(fake)).toHaveLength(1)
      expect(JSON.parse(logSpy.mock.lastCall[0])).toMatchObject({ event: 'fireflies_import_done', meetingId: MEETING, alreadySaved: true })
    } finally {
      logSpy.mockRestore()
    }
  })

  it('does not duplicate a meeting that is still saved for retry', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const fake = createFakeSupabase({})
      const ctx = runtimeFor(fake, env)
      await receiveFirefliesDelivery(ctx, webhookPayload(), { handle: () => new Promise(() => {}) })
      await importMeeting(fake, found(), MEETING)
      expect(await drainFirefliesRetries(ctx, { now: later() })).toEqual({ drained: 1, recovered: 1, requeued: 0 })
      expect(meetingNotes(fake)).toHaveLength(1)
      expect(parkedRetries(fake)).toHaveLength(0)
    } finally {
      logSpy.mockRestore()
    }
  })

  it('fails loudly without an id, or when Fireflies does not know the meeting', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const fake = createFakeSupabase({})
      await expect(importMeeting(fake, found())).rejects.toThrow('needs one Fireflies meeting id')
      await expect(importMeeting(fake, answer({ data: { transcript: null } }), 'unknown'))
        .rejects.toThrow('Fireflies transcript not found: unknown')
      expect(meetingNotes(fake)).toHaveLength(0)
    } finally {
      logSpy.mockRestore()
    }
  })
})

describe('whose meetings go in (#178)', () => {
  let logSpy
  beforeEach(() => { logSpy = vi.spyOn(console, 'log').mockImplementation(() => {}) })
  afterEach(() => vi.restoreAllMocks())
  const logged = (event) => logSpy.mock.calls.map(([line]) => JSON.parse(line)).filter((line) => line.event === event)
  const setup = (tables) => {
    const fake = createFakeSupabase({ tables })
    return { fake, ctx: runtimeFor(fake) }
  }
  const recordedBy = (id, email, over = {}) => {
    webhookPayload(id)
    upstream.set(id, { ...upstream.get(id), user: email && { email }, ...over })
    return { event: 'meeting.transcribed', meeting_id: id }
  }

  it('a sent meeting of a listed person goes in, a colleague\'s stays out and leaves nothing behind', async () => {
    const { fake, ctx } = setup()
    await deliver(ctx, recordedBy('ours', 'organizer@popcre.com'))
    const callsBefore = fake.calls.length
    await deliver(ctx, recordedBy('theirs', 'colleague@popcre.com'))

    expect(meetingNotes(fake).map((note) => note.fireflies_transcript_id)).toEqual(['ours'])
    expect(parkedRetries(fake)).toEqual([])
    const written = fake.calls.slice(callsBefore).filter((call) => call.op !== 'select').map((call) => call.table)
    expect(new Set(written)).toEqual(new Set(['fireflies_retry']))
    expect(logged('fireflies_meeting_refused')).toEqual([expect.objectContaining({ meetingId: 'theirs', reason: 'not_listed' })])
  })

  it('believes Fireflies about the owner, not the delivery itself', async () => {
    const { fake, ctx } = setup()
    const payload = webhookPayload()
    payload.transcript.user = { email: 'organizer@popcre.com' }
    recordedBy(MEETING, null)
    await deliver(ctx, payload)
    expect(meetingNotes(fake)).toEqual([])
    expect(logged('fireflies_meeting_refused')[0].reason).toBe('owner_unknown')
  })

  it('keeps the delivery and imports nothing while the setting is missing', async () => {
    const { fake, ctx } = setup({ 'public.admin_config': [] })
    const payload = recordedBy(MEETING, 'organizer@popcre.com')
    await expect(deliver(ctx, payload)).rejects.toThrow(MEETING_RULE_SETTING)
    expect(meetingNotes(fake)).toEqual([])
    expect(parkedRetries(fake)).toHaveLength(1)

    fake.rows.get('public.admin_config').push(ruleRow())
    expect((await drainFirefliesRetries(ctx, { now: later() })).recovered).toBe(1)
    expect(meetingNotes(fake)).toHaveLength(1)
  })

  it('counts attendance when the setting says so', async () => {
    const { fake, ctx } = setup({ 'public.admin_config': [ruleRow({ countAttended: true })] })
    await deliver(ctx, recordedBy(MEETING, 'colleague@popcre.com', { meeting_attendees: [{ email: 'organizer@popcre.com' }] }))
    expect(meetingNotes(fake)).toHaveLength(1)
  })

  it('leaves a stored meeting alone, even one outside the rule', async () => {
    const stored = { id: 'n1', fireflies_transcript_id: 'theirs' }
    const { fake, ctx } = setup({ 'crm.meeting_note': [stored] })
    await deliver(ctx, recordedBy('theirs', 'colleague@popcre.com'))
    expect(meetingNotes(fake)).toEqual([stored])
  })

  it('reroute finds a meeting that was never sent, and the next job imports it once', async () => {
    const { fake, ctx } = setup()
    recordedBy('unsent', 'organizer@popcre.com')
    recordedBy('theirs', 'colleague@popcre.com')
    const reroute = () => main(['node', 'worker', 'reroute'], ENV, { supabaseClient: fake, fetch: firefliesFetch })
    await reroute()
    expect(parkedRetries(fake).map((row) => row.meeting_id)).toEqual(['unsent'])
    // The test meetings are from 2025, so the one that goes in is also late.
    expect(logged('fireflies_meetings_missing')).toEqual([expect.objectContaining({ level: 'error', count: 1, meetingIds: ['unsent'] })])

    expect((await drainFirefliesRetries(ctx, { now: later() })).recovered).toBe(1)
    await reroute()
    expect(meetingNotes(fake).map((note) => note.fireflies_transcript_id)).toEqual(['unsent'])
    expect(parkedRetries(fake)).toEqual([])
    expect(logged('fireflies_meetings_missing')).toHaveLength(1)
  })

  it('judges a meeting once, and imports only a kept one', async () => {
    const { fake, ctx } = setup()
    judge.mockReturnValueOnce('{"kind":"company_running","also":null,"customer":"no","contract_terms":false,"licensor_forecast_or_introduction":false}')
    await deliver(ctx, recordedBy('accounts', 'organizer@popcre.com'))
    await deliver(ctx, recordedBy('accounts', 'organizer@popcre.com'))
    await deliver(ctx, recordedBy('silent', 'organizer@popcre.com', { sentences: [] }))
    await deliver(ctx, recordedBy('customer', 'organizer@popcre.com'))
    await deliver(ctx, recordedBy('theirs', 'colleague@popcre.com'))

    expect(meetingNotes(fake).map((note) => note.fireflies_transcript_id)).toEqual(['customer'])
    expect(parkedRetries(fake)).toEqual([])
    // The colleague's meeting is refused first, so it never reaches the AI.
    expect(judge).toHaveBeenCalledTimes(2)
    expect(fake.rows.get('crm.meeting_judgment').map((row) => [row.meeting_id, row.verdict])).toEqual([
      ['accounts', 'leave_out'], ['silent', 'leave_out'], ['customer', 'keep'],
    ])
    expect(logged('fireflies_meeting_not_kept')).toHaveLength(3)
    expect(JSON.stringify([logSpy.mock.calls, fake.rows.get('crm.meeting_judgment')])).not.toMatch(/Line review|canvas/)
  })

  it.each([
    ['the AI gives no usable answer', () => judge.mockReturnValueOnce('not sure')],
    ['the verdict cannot be saved', (fake) => fake.failNext('crm', 'meeting_judgment', 'offline', { op: 'upsert' })],
  ])('imports nothing and tries again when %s', async (_case, fail) => {
    const { fake, ctx } = setup()
    fail(fake)
    await expect(deliver(ctx, recordedBy(MEETING, 'organizer@popcre.com'))).rejects.toThrow('meeting judgment')
    expect(meetingNotes(fake)).toEqual([])
    expect(fake.rows.get('crm.meeting_judgment') ?? []).toEqual([])
    expect(parkedRetries(fake)).toHaveLength(1)

    expect((await drainFirefliesRetries(ctx, { now: later() })).recovered).toBe(1)
    expect(meetingNotes(fake)).toHaveLength(1)
  })

  it('a failed search is reported and does not stop the job', async () => {
    const { fake } = setup()
    const fetch = async () => new Response('{"errors":[{"message":"no access"}]}', { status: 200 })
    await main(['node', 'worker', 'reroute'], ENV, { supabaseClient: fake, fetch })
    expect(logged('fireflies_meeting_search_failed')).toHaveLength(1)
  })
})
