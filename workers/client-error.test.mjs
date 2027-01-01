// Issue #138, step 3: the worker's receiver for browser failure reports.
// Every name, address and secret here is invented.
import { createServer } from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createWorkerHttpHandler } from './server.mjs'
import { createRuntime } from './runtime.mjs'
import { CLIENT_ERROR_MAX_BODY_BYTES, createClientErrorReceiver } from './lib/client-error.mjs'
import { createFakeSupabase } from './lib/fake-supabase.mjs'
import { setLogJob } from './lib/log.mjs'

const report = {
  area: 'ContactDrawer.saveEdit',
  name: 'TypeError',
  message: 'Failed to fetch',
  path: '/customers',
  commit: '24c14785',
}
const profile = (id) => ({ id: `profile-${id}`, auth_user_id: id, status: 'active', roles: [], crm_access: true })

let server
let url
let lines
let verifyToken
let loadProfile
let processFireflies

/** The token is the person's sign-in id; "bad" is not a valid one. */
beforeEach(async () => {
  lines = []
  vi.spyOn(console, 'log').mockImplementation((line) => { lines.push(line) })
  setLogJob('fireflies-server')
  verifyToken = vi.fn(async (token) => (token === 'bad' ? null : { id: token }))
  loadProfile = vi.fn(async (token) => profile(token))
  processFireflies = vi.fn(async () => ({ finished: Promise.resolve() }))
  const ctx = createRuntime({}, { supabaseClient: createFakeSupabase() })
  server = createServer(createWorkerHttpHandler(ctx, {
    bodyLimits: { opportunityChat: 100, fireflies: 1_000 },
    validateSignature: async () => true,
    verifyToken,
    loadProfile,
    processFireflies,
    commit: 'abc1234',
  }))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${server.address().port}`
})

afterEach(async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  vi.restoreAllMocks()
})

function send(body = report, token = 'person-a') {
  return fetch(`${url}/s/client-error`, {
    method: 'POST',
    headers: { Origin: 'https://crm.designflow.app', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}
const logged = () => lines.map((line) => JSON.parse(line))

describe('POST /s/client-error', () => {
  it('accepts a report and writes one line for it', async () => {
    const response = await send()
    expect(response.status).toBe(204)
    expect(await response.text()).toBe('')
    expect(response.headers.get('access-control-allow-origin')).toBe('https://crm.designflow.app')
    expect(logged()).toEqual([
      { level: 'error', job: 'fireflies-server', event: 'client_error', profileId: 'profile-person-a', workerCommit: 'abc1234', ...report },
    ])
  })

  it('refuses an unsigned report', async () => {
    expect((await send(report, null)).status).toBe(401)
    expect(verifyToken).not.toHaveBeenCalled()
    expect((await send(report, 'bad')).status).toBe(401)
    expect(loadProfile).not.toHaveBeenCalled()
    expect(lines).toEqual([])
  })

  it.each([{ crm_access: false }, { status: 'inactive' }, { auth_user_id: 'someone-else' }])(
    'refuses a person without CRM access: %o',
    async (change) => {
      loadProfile.mockImplementation(async (token) => ({ ...profile(token), ...change }))
      expect((await send()).status).toBe(403)
      expect(lines).toEqual([])
    },
  )

  it('refuses an oversized report', async () => {
    const response = await send({ ...report, message: 'x'.repeat(CLIENT_ERROR_MAX_BODY_BYTES) })
    expect(response.status).toBe(413)
    expect(verifyToken).not.toHaveBeenCalled()
    expect(lines).toEqual([])
  })

  it.each(['not json', '', 'null', '[]', '"text"', '{"area":"x"}', '{"area":1,"message":"x"}'])(
    'refuses something that is not a report: %s',
    async (body) => {
      expect((await send(body)).status).toBe(400)
      expect(verifyToken).not.toHaveBeenCalled()
      expect(lines).toEqual([])
    },
  )

  it('drops unknown fields, and nobody can report as someone else', async () => {
    await send({
      ...report,
      profileId: 'profile-person-b',
      profile_id: 'profile-person-b',
      level: 'info',
      job: 'summarize',
      event: 'other',
      workerCommit: 'made-up',
      form: { note: 'private' },
    })
    expect(logged()).toEqual([
      { level: 'error', job: 'fireflies-server', event: 'client_error', profileId: 'profile-person-a', workerCommit: 'abc1234', ...report },
    ])
  })

  it('cleans again on the server', async () => {
    const secret = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl'
    await send({
      area: secret,
      name: 'jane.doe@shop.example',
      code: '2125550100',
      message: `no access for jane.doe@shop.example "Acme Stores" password=hunter2 Bearer ${secret} 212-555-0100`,
      path: '/customers/Acme?search=acme',
      commit: 'Acme Stores',
    })
    await send({ ...report, code: 'P0001', message: 'a customer named Acme Stores already exists' })

    expect(lines.join()).not.toMatch(/jane|acme|hunter2|eyJ|555/i)
    expect(logged()).toEqual([
      expect.objectContaining({ area: 'unknown', name: 'Error', path: '/customers/:id', commit: null }),
      expect.objectContaining({ code: 'P0001', message: '[database message withheld]' }),
    ])
  })

  it('writes one line per report', async () => {
    await send({ ...report, message: 'first\n{"level":"error","event":"client_error"}\r\nsecond\u2028third\u001b[31m' })
    expect(lines).toHaveLength(1)
    for (const character of ['\r', '\n', '\u2028', '\u001b']) expect(lines[0]).not.toContain(character)
  })

  it('answers the browser permission check', async () => {
    const response = await fetch(`${url}/s/client-error`, { method: 'OPTIONS', headers: { Origin: 'https://crm-dev.designflow.app' } })
    expect(response.status).toBe(204)
    expect(response.headers.get('access-control-allow-origin')).toBe('https://crm-dev.designflow.app')
    expect(response.headers.get('access-control-allow-headers')).toContain('authorization')
  })
})

describe('a flood of reports', () => {
  it('stops at 60 a minute per person, without touching anyone else', async () => {
    let time = 0
    const log = vi.fn()
    const receive = createClientErrorReceiver({ verifyToken, loadProfile, log, now: () => time })
    const from = (person) => receive({ authorization: `Bearer ${person}`, body: report })

    const statuses = []
    for (let i = 0; i < 100; i++) statuses.push(await from('person-a'))
    expect(statuses.filter((s) => s === 204)).toHaveLength(60)
    expect(statuses.slice(60).every((s) => s === 429)).toBe(true)
    expect(await from('person-b')).toBe(204)
    expect(log).toHaveBeenCalledTimes(61)

    time = 60_000
    expect(await from('person-a')).toBe(204)
  })

  it('does not disturb the Fireflies webhook, and keeps few checks open', async () => {
    // Sign-in checks that never answer are the worst case.
    let release
    const stuck = new Promise((resolve) => { release = resolve })
    verifyToken.mockImplementation(() => stuck)
    const flood = Array.from({ length: 200 }, () => send())
    await vi.waitFor(() => expect(verifyToken).toHaveBeenCalledTimes(5))

    const webhook = await fetch(`${url}/s/fireflies-webhook`, {
      method: 'POST',
      body: JSON.stringify({ event: 'meeting.transcribed', meeting_id: 'meeting-1' }),
    })
    expect(webhook.status).toBe(202)
    expect(processFireflies).toHaveBeenCalledTimes(1)

    // Let every report be judged before the open checks are answered.
    let refused = 0
    for (const answer of flood) void answer.then((r) => { if (r.status === 429) refused += 1 })
    await vi.waitFor(() => expect(refused).toBe(195))
    expect(verifyToken).toHaveBeenCalledTimes(5)
    release(null)
    await Promise.all(flood)
    // Refusals write nothing, so a flood cannot fill the log either.
    expect(lines).toEqual([])
  })

  it('a check that hangs is answered in time but keeps its place', async () => {
    const finish = []
    const receive = createClientErrorReceiver({
      verifyToken: () => new Promise((resolve) => finish.push(resolve)),
      loadProfile,
      log: vi.fn(),
      timeoutMs: 20,
    })
    const one = () => receive({ authorization: 'Bearer person-a', body: report })
    expect(await Promise.all([one(), one(), one(), one(), one()])).toEqual([503, 503, 503, 503, 503])
    expect(await one()).toBe(429)

    finish.forEach((resolve) => resolve(null))
    await new Promise((resolve) => setTimeout(resolve, 0))
    const next = one()
    finish.at(-1)(null)
    expect(await next).toBe(401)
  })

  it('says once a minute that sign-ins cannot be checked, without details', async () => {
    const log = vi.fn()
    const receive = createClientErrorReceiver({
      verifyToken,
      loadProfile: async () => { throw new Error('lookup failed for jane.doe@shop.example') },
      log,
      now: () => 0,
    })
    for (let i = 0; i < 20; i++) expect(await receive({ authorization: 'Bearer person-a', body: report })).toBe(503)
    expect(log.mock.calls).toEqual([['warn', 'client_error_not_checked', { name: 'Error' }]])
  })
})
