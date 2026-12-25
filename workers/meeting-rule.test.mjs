import { describe, expect, it, vi } from 'vitest'
import {
  compareMeetings, decideMeeting, listMeetings, loadMeetingRule, MEETING_RULE_SETTING, parseMeetingRule,
} from './lib/meeting-rule.mjs'
import { createFakeSupabase } from './lib/fake-supabase.mjs'

const SETTING = { people: ['Sales@popcre.example'], countAttended: false, importFrom: '2026-12-26T00:00:00-05:00' }
const rule = (over = {}) => parseMeetingRule({ ...SETTING, ...over })
const START = Date.parse(SETTING.importFrom)
const HOUR = 60 * 60_000
const meeting = (over = {}) => ({
  id: 'm1', date: START + HOUR, participants: [], user: { email: 'sales@popcre.example' }, ...over,
})
const byColleague = { user: { email: 'colleague@popcre.example' } }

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
    ['participants', { participants: ['Sam Sales <SALES@popcre.example>'] }],
    ['participants in one comma list', { participants: ['buyer@acme.example,sales@popcre.example'] }],
    ['attendees', { meeting_attendees: [{ email: 'sales@popcre.example' }] }],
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
    expect(decideMeeting(meeting({ user: { email: 'presales@popcre.example' } }), rule()).allowed).toBe(false)
  })
})

describe('the setting', () => {
  it.each([
    ['nothing', undefined],
    ['no people', { ...SETTING, people: [] }],
    ['a name instead of an address', { ...SETTING, people: ['Sam'] }],
    ['no answer on attendance', { ...SETTING, countAttended: undefined }],
    ['a start without a time zone', { ...SETTING, importFrom: '2026-12-26' }],
  ])('is refused with %s', (_what, value) => {
    expect(() => parseMeetingRule(value)).toThrow(MEETING_RULE_SETTING)
  })

  it('is read from the shared settings', async () => {
    const fake = createFakeSupabase({ tables: { 'public.admin_config': [{ key: MEETING_RULE_SETTING, value: SETTING }] } })
    expect((await loadMeetingRule(fake)).people).toEqual(new Set(['sales@popcre.example']))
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

  it('reports an allowed meeting older than a day, even while it waits', () => {
    const late = { now: START + 26 * HOUR }
    expect(compare([meeting()], { ...late, saved: new Set(['m1']) }).overdue).toEqual(['m1'])
    expect(compare([meeting()], { ...late, inCrm: new Set(['m1']) }).overdue).toEqual([])
    expect(compare([meeting(byColleague)], late).overdue).toEqual([])
  })
})
