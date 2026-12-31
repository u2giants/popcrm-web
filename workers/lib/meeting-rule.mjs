// Whose meetings go into the CRM (issue #178). The company rule is in
// shared-db docs/business-rules/email-capture-and-program-linkage.md, "Whose
// meetings go into the CRM". This file is the only place that applies it, for
// meetings that Fireflies sends and for meetings the timer job finds.
//
// The people are a setting in the shared database, never in this public
// repository: public.admin_config, key CRM_MEETING_IMPORT, for example
//   { "people": ["someone@example.com"], "countAttended": false,
//     "importFrom": "2026-12-27T00:00:00-05:00",
//     "olderMeetings": "none", "olderFrom": "2026-04-01T00:00:00-04:00" }
// people        whose meetings go in, by exact company address
// countAttended false: only meetings one of them recorded
//               true: also meetings one of them is listed in as a participant
// importFrom    from this moment every allowed meeting goes in
// olderMeetings what the timer job does with allowed meetings from before that:
//               none, outside (someone from outside POP is listed) or all
// olderFrom     how far back it then looks; not needed with none
import { INTERNAL_DOMAIN } from '../../shared/crm-rules/domains.mjs'

export const MEETING_RULE_SETTING = 'CRM_MEETING_IMPORT'

// The Fireflies fields a decision needs. `user` is the person the meeting was
// recorded for. Fireflies leaves it empty when it will not say who that is.
export const MEETING_RULE_FIELDS = 'id date participants organizer_email user { email } meeting_attendees { email }'

const PAGE_SIZE = 50 // the most Fireflies returns at once
const MAX_PAGES = 100
const DAY_MS = 24 * 60 * 60_000
const OLDER_CHOICES = ['none', 'outside', 'all']
const ID_BATCH = 100
const ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/

const address = (value) => {
  const text = String(value ?? '')
  const cleaned = (text.match(/<([^>]+)>/)?.[1] ?? text).trim().toLowerCase()
  return ADDRESS.test(cleaned) ? cleaned : ''
}

const listedAddresses = (meeting) => [
  ...(meeting?.participants ?? []),
  ...(meeting?.meeting_attendees ?? []).map((attendee) => attendee?.email),
].flatMap((entry) => String(entry ?? '').split(',')).map(address).filter(Boolean)

const hasOutsidePerson = (meeting) => [...listedAddresses(meeting), address(meeting?.organizer_email)]
  .some((person) => person && !person.endsWith(`@${INTERNAL_DOMAIN}`))

// A date without a time zone would mean a different moment on each server.
const moment = (value) => (/(Z|[+-]\d\d:\d\d)$/.test(value ?? '') ? Date.parse(value) : NaN)

/** Throws unless the whole setting is valid, so a typing mistake never widens or empties the rule. */
export function parseMeetingRule(value) {
  const invalid = (what) => new Error(`meeting rule setting ${MEETING_RULE_SETTING}: ${what}`)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid('missing')
  if (!Array.isArray(value.people) || !value.people.length) throw invalid('people is empty')
  const people = value.people.map(address)
  if (people.some((person) => !person)) throw invalid('people holds something that is not an address')
  if (typeof value.countAttended !== 'boolean') throw invalid('countAttended must be true or false')
  const importFrom = moment(value.importFrom)
  if (Number.isNaN(importFrom)) throw invalid('importFrom must be a time with its time zone')
  const { olderMeetings } = value
  if (!OLDER_CHOICES.includes(olderMeetings)) throw invalid(`olderMeetings must be one of ${OLDER_CHOICES.join(', ')}`)
  const olderFrom = olderMeetings === 'none' ? importFrom : moment(value.olderFrom)
  if (!(olderFrom <= importFrom)) throw invalid('olderFrom must be a time with its time zone, before importFrom')
  return { people: new Set(people), countAttended: value.countAttended, importFrom, olderMeetings, olderFrom }
}

export async function loadMeetingRule(supabase) {
  const { data, error } = await supabase.schema('public').from('admin_config')
    .select('value').eq('key', MEETING_RULE_SETTING).limit(1)
  if (error) throw new Error(`meeting rule setting could not be read: ${error.message}`)
  return parseMeetingRule(data?.[0]?.value)
}

/** One decision per meeting. Anything that cannot be identified stays out. */
export function decideMeeting(meeting, rule) {
  const owner = address(meeting?.user?.email)
  if (owner && rule.people.has(owner)) return { allowed: true, reason: 'recorded' }
  if (rule.countAttended && listedAddresses(meeting).some((person) => rule.people.has(person))) {
    return { allowed: true, reason: 'attended' }
  }
  return { allowed: false, reason: owner ? 'not_listed' : 'owner_unknown' }
}

/** Every meeting since `from`. `query` runs one Fireflies request and returns its data. */
export async function listMeetings(query, from) {
  const found = new Map()
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const data = await query(
      `query Meetings($limit: Int, $skip: Int, $from: DateTime) {
        transcripts(limit: $limit, skip: $skip, fromDate: $from) { ${MEETING_RULE_FIELDS} }
      }`,
      { limit: PAGE_SIZE, skip: page * PAGE_SIZE, from: new Date(from).toISOString() },
    )
    // An empty answer must not look like "no meetings".
    if (!Array.isArray(data?.transcripts)) throw new Error('Fireflies returned no meeting list')
    for (const meeting of data.transcripts) if (meeting?.id) found.set(meeting.id, meeting)
    if (data.transcripts.length < PAGE_SIZE) return [...found.values()]
  }
  throw new Error(`Fireflies meeting list is longer than ${MAX_PAGES} pages`)
}

function dateIsCovered(meeting, rule) {
  const at = Number(meeting.date)
  if (at >= rule.importFrom) return true
  return at >= rule.olderFrom && (rule.olderMeetings === 'all' || hasOutsidePerson(meeting))
}

/**
 * Compares the list with the CRM. `inCrm`, `saved` and `judged` are sets of
 * Fireflies ids: meetings already stored, deliveries waiting to be processed,
 * and meetings with a remembered verdict (meeting-relevance.mjs). A judged one
 * that is not waiting is finished: refused, left to a person, or deleted by one.
 */
export function compareMeetings({ meetings, rule, inCrm, saved, judged, now = Date.now() }) {
  const result = { toSave: [], overdue: [], refused: { not_listed: 0, owner_unknown: 0 } }
  for (const meeting of meetings) {
    if (inCrm.has(meeting.id) || !dateIsCovered(meeting, rule)) continue
    if (judged.has(meeting.id) && !saved.has(meeting.id)) continue
    const { allowed, reason } = decideMeeting(meeting, rule)
    if (!allowed) {
      result.refused[reason] += 1
      continue
    }
    if (!saved.has(meeting.id)) result.toSave.push(meeting.id)
    if (now - Number(meeting.date) > DAY_MS) result.overdue.push(meeting.id)
  }
  return result
}

/**
 * The timer job's step: finds allowed meetings that never arrived and saves them
 * as deliveries in crm.fireflies_retry, which the existing jobs work through.
 * Never touches a delivery that is already saved.
 */
export async function saveMissingMeetings({ supabase, query, now = Date.now() }) {
  const rule = await loadMeetingRule(supabase)
  const meetings = await listMeetings(query, rule.olderFrom)
  const ids = meetings.map((meeting) => meeting.id)
  // Asked per id in batches: a plain read of the whole table stops at 1,000 rows.
  const known = async (table, column) => {
    const found = new Set()
    for (let start = 0; start < ids.length; start += ID_BATCH) {
      const { data, error } = await supabase.schema('crm').from(table)
        .select(column).in(column, ids.slice(start, start + ID_BATCH))
      if (error) throw new Error(`${table} could not be read: ${error.message}`)
      for (const row of data) found.add(row[column])
    }
    return found
  }
  // Waiting deliveries first: a meeting leaves that table only after it is in
  // the CRM or has a verdict, so it is always seen in one of the three.
  const saved = await known('fireflies_retry', 'meeting_id')
  const inCrm = await known('meeting_note', 'fireflies_transcript_id')
  const judged = await known('meeting_judgment', 'meeting_id')
  const result = compareMeetings({ meetings, rule, inCrm, saved, judged, now })
  if (result.toSave.length) {
    const { error } = await supabase.schema('crm').from('fireflies_retry').upsert(
      result.toSave.map((id) => ({ meeting_id: id, payload: { event: 'meeting.transcribed', meeting_id: id } })),
      { onConflict: 'meeting_id', ignoreDuplicates: true },
    )
    if (error) throw new Error(`missing meetings could not be saved: ${error.message}`)
  }
  return { listed: meetings.length, ...result }
}
