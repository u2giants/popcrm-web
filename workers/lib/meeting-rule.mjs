// Whose meetings go into the CRM (issue #178). The company rule is in
// shared-db docs/business-rules/email-capture-and-program-linkage.md, "Whose
// meetings go into the CRM". This file is the only place that applies it, for
// meetings that Fireflies sends and for meetings the timer job finds.
//
// The people are a setting in the shared database, never in this public
// repository: public.admin_config, key CRM_MEETING_IMPORT, for example
//   { "people": ["someone@example.com"], "countAttended": false,
//     "importFrom": "2026-12-26T00:00:00-05:00" }
// people        whose meetings go in, by exact company address
// countAttended false: only meetings one of them recorded
//               true: also meetings one of them is listed in as a participant
// importFrom    the timer job leaves older meetings alone
export const MEETING_RULE_SETTING = 'CRM_MEETING_IMPORT'

// The Fireflies fields a decision needs. `user` is the person the meeting was
// recorded for. Fireflies leaves it empty when it will not say who that is.
export const MEETING_RULE_FIELDS = 'id date participants user { email } meeting_attendees { email }'

const PAGE_SIZE = 50 // the most Fireflies returns at once
const MAX_PAGES = 100
const DAY_MS = 24 * 60 * 60_000
const ADDRESS = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/

const address = (value) => {
  const text = String(value ?? '')
  const cleaned = (text.match(/<([^>]+)>/)?.[1] ?? text).trim().toLowerCase()
  return ADDRESS.test(cleaned) ? cleaned : ''
}

/** Throws unless the whole setting is valid, so a typing mistake never widens or empties the rule. */
export function parseMeetingRule(value) {
  const invalid = (what) => new Error(`meeting rule setting ${MEETING_RULE_SETTING}: ${what}`)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid('missing')
  if (!Array.isArray(value.people) || !value.people.length) throw invalid('people is empty')
  const people = value.people.map(address)
  if (people.some((person) => !person)) throw invalid('people holds something that is not an address')
  if (typeof value.countAttended !== 'boolean') throw invalid('countAttended must be true or false')
  // A date without a time zone would mean a different moment on each server.
  const importFrom = /(Z|[+-]\d\d:\d\d)$/.test(value.importFrom ?? '') ? Date.parse(value.importFrom) : NaN
  if (Number.isNaN(importFrom)) throw invalid('importFrom must be a time with its time zone')
  return { people: new Set(people), countAttended: value.countAttended, importFrom }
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
  if (rule.countAttended) {
    const listed = [
      ...(meeting?.participants ?? []),
      ...(meeting?.meeting_attendees ?? []).map((attendee) => attendee?.email),
    ].flatMap((entry) => String(entry ?? '').split(',')).map(address)
    if (listed.some((person) => person && rule.people.has(person))) return { allowed: true, reason: 'attended' }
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

/**
 * Compares the list with the CRM. `inCrm` and `saved` are sets of Fireflies ids:
 * meetings already stored, and deliveries already waiting to be processed.
 */
export function compareMeetings({ meetings, rule, inCrm, saved, now = Date.now() }) {
  const result = { toSave: [], overdue: [], refused: { not_listed: 0, owner_unknown: 0 } }
  for (const meeting of meetings) {
    const at = Number(meeting.date)
    if (inCrm.has(meeting.id) || !(at >= rule.importFrom)) continue
    const { allowed, reason } = decideMeeting(meeting, rule)
    if (!allowed) {
      result.refused[reason] += 1
      continue
    }
    if (!saved.has(meeting.id)) result.toSave.push(meeting.id)
    if (now - at > DAY_MS) result.overdue.push(meeting.id)
  }
  return result
}
