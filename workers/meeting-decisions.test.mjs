import { createServer } from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createWorkerHttpHandler } from './server.mjs'
import { createRuntime } from './runtime.mjs'
import { createFakeSupabase } from './lib/fake-supabase.mjs'

// A person decides about the meetings the filter was unsure of (#178). Runs the
// real web service on this computer, with the database and Fireflies faked.

const ENV = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'test-only-service-key',
  FIREFLIES_API_KEY: 'test-only-fireflies-key',
  OPENAI_API_KEY: 'test-only-openai-key',
}
const RULE = { people: ['sam@popcre.com'], countAttended: false, importFrom: '2025-01-01T00:00:00Z', olderMeetings: 'none' }
const PATH = '/s/unsure-meetings'

const meeting = (id) => ({
  id, title: `Title ${id}`, date: 1765000000000, participants: ['Buyer One <buyer@acme.example>'],
  organizer_email: 'sam@popcre.com', user: { email: 'sam@popcre.com' },
  summary: { overview: 'PRIVATE SUMMARY', action_items: [] },
  sentences: [{ speaker_name: 'Sam', text: 'PRIVATE WORDS' }],
})
const unsure = (id, at) => ({ meeting_id: id, verdict: 'unsure', reason: 'Not clear what it is about', decided_by: 'model', decided_at: at })

let fake
let firefliesCalls
let work
let server
let profile
beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  fake = createFakeSupabase({
    tables: {
      'public.admin_config': [{ key: 'CRM_MEETING_IMPORT', value: RULE }],
      'crm.meeting_judgment': [
        unsure('older', '2026-12-01T00:00:00Z'),
        { ...unsure('out', '2026-12-02T00:00:00Z'), verdict: 'leave_out' },
        unsure('newer', '2026-12-03T00:00:00Z'),
      ],
    },
  })
  firefliesCalls = []
  const fetchFake = async (_url, init) => {
    const { query, variables } = JSON.parse(init.body)
    firefliesCalls.push(query)
    const known = variables.transcriptId !== 'gone'
    return new Response(JSON.stringify({ data: { transcript: known ? meeting(variables.transcriptId) : null } }), { status: 200 })
  }
  const ctx = createRuntime(ENV, { supabaseClient: fake, fetch: fetchFake })
  work = []
  profile = { id: 'person-1', auth_user_id: 'user-1', status: 'active', crm_access: true, roles: ['sales'] }
  server = createServer(createWorkerHttpHandler(ctx, {
    bodyLimits: { opportunityChat: 65_536, fireflies: 1_048_576 },
    verifyToken: async (token) => (token === 'good' ? { id: 'user-1' } : null),
    loadProfile: async () => profile,
    trackWork: (promise) => work.push(promise),
    log: vi.fn(),
  }))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
})
afterEach(async () => {
  vi.restoreAllMocks()
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
})

async function call(body, token = 'good') {
  const response = await fetch(`http://127.0.0.1:${server.address().port}${PATH}`, {
    method: body ? 'POST' : 'GET',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    ...(body && { body: JSON.stringify(body) }),
  })
  const answer = { status: response.status, body: await response.json() }
  await Promise.all(work)
  return answer
}
const verdictOf = (id) => fake.rows.get('crm.meeting_judgment').find((row) => row.meeting_id === id)
const notes = () => (fake.rows.get('crm.meeting_note') ?? []).map((note) => note.fireflies_transcript_id)

describe('the list of unsure meetings', () => {
  it('shows title, date, participants and reason, newest first, and nothing else', async () => {
    const { status, body } = await call()
    expect(status).toBe(200)
    expect(body.total).toBe(2)
    expect(body.meetings.map((row) => row.id)).toEqual(['newer', 'older'])
    expect(body.meetings[0]).toEqual({
      id: 'newer', title: 'Title newer', date: new Date(1765000000000).toISOString(),
      participants: 'Buyer One <buyer@acme.example>, Meeting Organizer <sam@popcre.com>', reason: 'Not clear what it is about',
    })
    expect(firefliesCalls.join()).not.toMatch(/summary|sentences/)
  })

  it('asks Fireflies only once per meeting', async () => {
    await call()
    await call()
    expect(firefliesCalls).toHaveLength(2)
  })

  it('still lists a meeting that Fireflies cannot describe', async () => {
    fake.rows.set('crm.meeting_judgment', [unsure('gone', '2026-12-04T00:00:00Z')])
    expect((await call()).body.meetings).toEqual([
      { id: 'gone', title: null, date: null, participants: '', reason: 'Not clear what it is about' },
    ])
  })
})

describe('a person decides', () => {
  it('keep imports the meeting without asking the AI, and remembers who said so', async () => {
    expect(await call({ meetingId: 'newer', verdict: 'keep' })).toEqual({ status: 200, body: { success: true } })
    expect(notes()).toEqual(['newer'])
    expect(verdictOf('newer')).toMatchObject({ verdict: 'keep', decided_by: 'person:person-1' })
    expect(fake.rows.get('crm.fireflies_retry')).toEqual([])
  })

  it('leave out keeps it out of the CRM and off the list', async () => {
    expect((await call({ meetingId: 'newer', verdict: 'leave_out' })).status).toBe(200)
    expect(notes()).toEqual([])
    expect((await call()).body.meetings.map((row) => row.id)).toEqual(['older'])
  })

  it('a kept meeting whose import fails stays saved for the next job', async () => {
    fake.failNext('crm', 'meeting_note', 'offline', { op: 'upsert' })
    expect((await call({ meetingId: 'newer', verdict: 'keep' })).status).toBe(200)
    expect(notes()).toEqual([])
    expect(fake.rows.get('crm.fireflies_retry').map((row) => row.meeting_id)).toEqual(['newer'])
  })

  it('nothing is decided when the meeting cannot be saved for import', async () => {
    fake.failNext('crm', 'fireflies_retry', 'offline', { op: 'upsert' })
    expect((await call({ meetingId: 'newer', verdict: 'keep' })).status).toBe(503)
    expect(verdictOf('newer').verdict).toBe('unsure')
  })

  it.each([['already left out', 'out'], ['never judged', 'unknown']])('refuses a meeting that was %s', async (_case, meetingId) => {
    expect((await call({ meetingId, verdict: 'keep' })).status).toBe(409)
    expect(notes()).toEqual([])
    expect(fake.rows.get('crm.fireflies_retry') ?? []).toEqual([])
  })

  it.each([
    ['another verdict', { meetingId: 'newer', verdict: 'unsure' }],
    ['no meeting', { verdict: 'keep' }],
    ['a list', ['newer']],
  ])('refuses %s', async (_case, body) => {
    expect((await call(body)).status).toBe(400)
    expect(verdictOf('newer').verdict).toBe('unsure')
  })
})

describe('who may use it', () => {
  it('nobody without a sign-in, or without access to the CRM', async () => {
    expect((await call(undefined, null)).status).toBe(401)
    expect((await call(undefined, 'bad')).status).toBe(401)
    profile.crm_access = false
    expect((await call()).status).toBe(403)
    expect((await call({ meetingId: 'newer', verdict: 'keep' })).status).toBe(403)
    expect(firefliesCalls).toEqual([])
  })

  it('staff who may not change meetings can see the list but not decide', async () => {
    profile.roles = ['designer']
    expect((await call()).status).toBe(200)
    expect((await call({ meetingId: 'newer', verdict: 'keep' })).status).toBe(403)
    expect(verdictOf('newer').verdict).toBe('unsure')
  })
})
