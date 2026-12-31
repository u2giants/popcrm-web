import { describe, expect, it, vi } from 'vitest'
import {
  compareMeetings, decideMeeting, listMeetings, loadMeetingRule, MEETING_RULE_SETTING, parseMeetingRule,
  saveMissingMeetings,
} from './lib/meeting-rule.mjs'
import { createFakeSupabase } from './lib/fake-supabase.mjs'

const SETTING = {
  people: ['Sales@popcre.com'], countAttended: false, importFrom: '2026-12-26T00:00:00-05:00', olderMeetings: 'none',
}
const rule = (over = {}) => parseMeetingRule({ ...SETTING, ...over })
const START = Date.parse(SETTING.importFrom)
const HOUR = 60 * 60_000
const meeting = (over = {}) => ({
  id: 'm1', date: START + HOUR, participants: [], user: { email: 'sales@popcre.com' }, ...over,
})
const byColleague = { user: { email: 'colleague@popcre.com' } }

describe('whose meetings go into the CRM', () => {
  it('lets in a meeting recorded by a listed person', () => {
    expect(decideMeeting(meeting(), rule())).toEqual({ allowed: true, reason: 'recorded' })
  })

  it('keeps out a colleague who is not listed, even with outside people present', () => {
    const other = meeting({ ...byColleague, participants: ['buyer@acme.example'] })
    for (const countAttended of [false, true]) {
      expect(decideMeeting(other, rule({ countAttended }))).toEqual({ allowed: false, reason: 'not_listed' })
    }
  })

  it.each([
    ['participants', { participants: ['Sam Sales <SALES@popcre.com>'] }],
    ['participants in one comma list', { participants: ['buyer@acme.example,sales@popcre.com'] }],
    ['attendees', { meeting_attendees: [{ email: 'sales@popcre.com' }] }],
  ])('counts a listed person in %s only when the setting says so', (_where, listed) => {
    const attended = meeting({ ...byColleague, ...listed })
    expect(decideMeeting(attended, rule()).allowed).toBe(false)
    expect(decideMeeting(attended, rule({ countAttended: true }))).toEqual({ allowed: true, reason: 'attended' })
  })

  it.each([[null], [undefined], [{ email: null }], [{ email: 'not an address' }]])('refuses when the owner is %o', (user) => {
    for (const countAttended of [false, true]) {
      expect(decideMeeting({ ...meeting(), user }, rule({ countAttended }))).toEqual({ allowed: false, reason: 'owner_unknown' })
    }
  })

  it('does not accept an address that only contains a listed one', () => {
    expect(decideMeeting(meeting({ user: { email: 'presales@popcre.com' } }), rule()).allowed).toBe(false)
  })
})

describe('the setting', () => {
  it.each([
    ['nothing', undefined],
    ['no people', { ...SETTING, people: [] }],
    ['a name instead of an address', { ...SETTING, people: ['Sam'] }],
    ['no answer on attendance', { ...SETTING, countAttended: undefined }],
    ['a start without a time zone', { ...SETTING, importFrom: '2026-12-26' }],
    ['no answer on older meetings', { ...SETTING, olderMeetings: undefined }],
    ['older meetings but no date', { ...SETTING, olderMeetings: 'all' }],
    ['an older date after the start', { ...SETTING, olderMeetings: 'all', olderFrom: '2027-01-01T00:00:00Z' }],
  ])('is refused with %s', (_what, value) => {
    expect(() => parseMeetingRule(value)).toThrow(MEETING_RULE_SETTING)
  })

  it('is read from the shared settings', async () => {
    const fake = createFakeSupabase({ tables: { 'public.admin_config': [{ key: MEETING_RULE_SETTING, value: SETTING }] } })
    expect((await loadMeetingRule(fake)).people).toEqual(new Set(['sales@popcre.com']))
  })

  it('stops the import when it is missing', async () => {
    await expect(loadMeetingRule(createFakeSupabase({ tables: { 'public.admin_config': [] } }))).rejects.toThrow('missing')
  })
})

describe('the meeting list', () => {
  it('reads every page and lists a meeting once', async () => {
    const page = Array.from({ length: 50 }, (_, i) => ({ id: `a${i}` }))
    const query = vi.fn().mockResolvedValueOnce({ transcripts: page })
      .mockResolvedValueOnce({ transcripts: [{ id: 'a49' }, { id: 'b' }] })
    expect(await listMeetings(query, START)).toHaveLength(51)
    expect(query.mock.calls.map(([, variables]) => variables.skip)).toEqual([0, 50])
  })

  it('fails on an answer without a list', async () => {
    await expect(listMeetings(async () => ({}), START)).rejects.toThrow('no meeting list')
  })
})

describe('comparing the list with the CRM', () => {
  const compare = (meetings, over = {}) => compareMeetings({
    judged: new Set(),
    meetings, rule: rule(), inCrm: new Set(), saved: new Set(), now: START + 2 * HOUR, ...over,
  })

  it('saves the allowed meeting and leaves the others out', () => {
    expect(compare([meeting(), meeting({ id: 'm2', ...byColleague }), meeting({ id: 'm3', user: null })])).toEqual({
      toSave: ['m1'], overdue: [], refused: { not_listed: 1, owner_unknown: 1 },
    })
  })

  it('never saves a meeting that is stored or already waiting', () => {
    expect(compare([meeting()], { inCrm: new Set(['m1']) }).toSave).toEqual([])
    expect(compare([meeting()], { saved: new Set(['m1']) }).toSave).toEqual([])
  })

  it('leaves meetings from before the start date alone', () => {
    expect(compare([meeting({ date: START - 1 }), meeting({ id: 'm2', date: null })], { now: START + 48 * HOUR }))
      .toMatchObject({ toSave: [], overdue: [] })
  })

  it.each([
    ['none', []], ['outside', ['guest', 'organizer']], ['all', ['guest', 'organizer', 'internal']],
  ])('with older meetings set to %s saves %o', (olderMeetings, expected) => {
    const older = { date: START - 24 * HOUR }
    const meetings = [
      meeting({ id: 'guest', ...older, participants: ['buyer@acme.example'] }),
      meeting({ id: 'organizer', ...older, organizer_email: 'buyer@acme.example' }),
      meeting({ id: 'internal', ...older, participants: ['designer@popcre.com'] }),
      meeting({ id: 'colleague', ...older, ...byColleague, participants: ['buyer@acme.example'] }),
      meeting({ id: 'too-old', date: START - 72 * HOUR, participants: ['buyer@acme.example'] }),
    ]
    const olderFrom = new Date(START - 48 * HOUR).toISOString()
    expect(compare(meetings, { rule: rule({ olderMeetings, olderFrom }) }).toSave).toEqual(expected)
  })

  it('reports an allowed meeting older than a day, even while it waits', () => {
    const late = { now: START + 26 * HOUR }
    expect(compare([meeting()], { ...late, saved: new Set(['m1']) }).overdue).toEqual(['m1'])
    expect(compare([meeting()], { ...late, inCrm: new Set(['m1']) }).overdue).toEqual([])
    expect(compare([meeting(byColleague)], late).overdue).toEqual([])
  })

  it('does not look again for a judged meeting, unless it still waits to be stored', () => {
    const late = { now: START + 26 * HOUR, judged: new Set(['m1']) }
    expect(compare([meeting()], late)).toMatchObject({ toSave: [], overdue: [] })
    expect(compare([meeting()], { ...late, saved: new Set(['m1']) })).toMatchObject({ toSave: [], overdue: ['m1'] })
  })
})

describe('saving the missing meetings', () => {
  const run = (fake, meetings) => saveMissingMeetings({
    supabase: fake, query: async () => ({ transcripts: meetings }), now: START + 2 * HOUR,
  })
  const setting = { 'public.admin_config': [{ key: MEETING_RULE_SETTING, value: SETTING }] }

  it('saves only the allowed one that is not known, and repeating it adds nothing', async () => {
    const waiting = { meeting_id: 'waiting', payload: { original: true }, attempts: 3 }
    const fake = createFakeSupabase({ tables: {
      ...setting,
      'crm.meeting_note': [{ fireflies_transcript_id: 'stored' }],
      'crm.fireflies_retry': [waiting],
    } })
    const meetings = [
      meeting({ id: 'new' }), meeting({ id: 'stored' }), meeting({ id: 'waiting' }),
      meeting({ id: 'other', ...byColleague }),
    ]
    expect(await run(fake, meetings)).toMatchObject({ listed: 4, toSave: ['new'] })
    expect((await run(fake, meetings)).toSave).toEqual([])
    const rows = fake.rows.get('crm.fireflies_retry')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual(waiting)
    expect(rows[1]).toMatchObject({ meeting_id: 'new', payload: { event: 'meeting.transcribed', meeting_id: 'new' } })
  })

  it.each([['crm', 'meeting_note'], ['crm', 'fireflies_retry'], ['crm', 'meeting_judgment'], ['public', 'admin_config']])(
    'saves nothing when %s.%s cannot be read', async (schema, table) => {
      const fake = createFakeSupabase({ tables: setting })
      fake.failNext(schema, table)
      await expect(run(fake, [meeting()])).rejects.toThrow('injected failure')
      expect(fake.rows.get('crm.fireflies_retry') ?? []).toEqual([])
    },
  )
})
