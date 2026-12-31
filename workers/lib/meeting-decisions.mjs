// The Meetings page's list of unsure meetings (#178): what the worker answers
// when it is opened, and when a person says keep or leave out.
//
// crm.meeting_judgment holds no meeting content, so the title, date and
// participants come from Fireflies and are only kept in memory. The summary and
// the transcript are never sent: the meeting is not in the CRM yet.
import { errorFields } from './log.mjs'
import { authorizeCrmUser } from './worker-foundation.mjs'

export const MEETING_DECISIONS_PATH = '/s/unsure-meetings'
export const MEETING_DECISION_MAX_BODY_BYTES = 1024

// Who may change a meeting: the write policy of crm.meeting_note.
const DECIDING_ROLES = ['administrator', 'sales', 'licensing']
// Fireflies allows 60 requests a minute, and each meeting costs one.
const SHOWN = 25
const COUNTED = 200

/**
 * @param {{
 *   db: () => any,
 *   verifyToken: (token: string) => Promise<any>,
 *   loadProfile: (token: string) => Promise<any>,
 *   describe: (meetingId: string) => Promise<{ title: string | null, date: string | null, participants: string }>,
 *   save: (meetingId: string) => Promise<unknown>,
 *   importSaved: (meetingId: string) => Promise<unknown>,
 *   log: (level: any, event: string, fields?: any) => void,
 * }} deps `save` stores a delivery; `importSaved` works through the stored one
 */
export function createMeetingDecisions({ db, verifyToken, loadProfile, describe, save, importSaved, log }) {
  const described = new Map()
  const table = () => db().schema('crm').from('meeting_judgment')
  const rowsOf = async (query) => {
    const { data, error } = await query
    if (error) throw new Error(`meeting judgment: ${error.message}`)
    return data
  }

  async function signIn(authorization) {
    const token = /^Bearer (\S+)$/.exec(authorization || '')?.[1] ?? ''
    let roles = []
    const access = await authorizeCrmUser(token, {
      verifyToken,
      loadProfile: async (value) => {
        const profile = await loadProfile(value)
        roles = Array.isArray(profile?.roles) ? profile.roles : []
        return profile
      },
    })
    return { ...access, mayDecide: roles.some((role) => DECIDING_ROLES.includes(role)) }
  }

  async function withDetails({ meeting_id: id, reason }) {
    try {
      if (!described.has(id)) described.set(id, await describe(id))
      return { id, reason, ...described.get(id) }
    } catch (error) {
      // Still listed, so a person sees that something is waiting.
      log('warn', 'unsure_meeting_not_described', { meetingId: id, ...errorFields(error) })
      return { id, reason, title: null, date: null, participants: '' }
    }
  }

  return {
    /** The meetings that wait for a person, newest first. */
    async list(authorization) {
      const access = await signIn(authorization)
      if (access.status !== 200) return { status: access.status, body: { error: access.error } }
      const waiting = await rowsOf(table().select('meeting_id,reason').eq('verdict', 'unsure')
        .order('decided_at', { ascending: false }).limit(COUNTED))
      const meetings = await Promise.all(waiting.slice(0, SHOWN).map(withDetails))
      return { status: 200, body: { total: waiting.length, meetings } }
    },

    /**
     * One person's answer. `finished` is the import still running after a keep.
     * @returns {Promise<{ status: number, body: object, finished?: Promise<unknown> }>}
     */
    async decide(authorization, body) {
      const access = await signIn(authorization)
      if (access.status !== 200) return { status: access.status, body: { error: access.error } }
      if (!access.mayDecide) return { status: 403, body: { error: 'forbidden' } }
      const { meetingId, verdict } = body && typeof body === 'object' ? body : {}
      if (typeof meetingId !== 'string' || !meetingId || !['keep', 'leave_out'].includes(verdict)) {
        return { status: 400, body: { error: 'invalid_request' } }
      }
      const [row] = await rowsOf(table().select('verdict').eq('meeting_id', meetingId).limit(1))
      if (row?.verdict !== 'unsure') return { status: 409, body: { error: 'not_waiting' } }
      // Saved before the answer: a kept meeting that is not waiting to be
      // imported would count as finished, and would never arrive.
      if (verdict === 'keep') await save(meetingId)
      // Only while still unsure, so the first of two people's answers stays.
      const changed = await rowsOf(table()
        .update({ verdict, decided_by: `person:${access.profileId}`, decided_at: new Date().toISOString() })
        .eq('meeting_id', meetingId).eq('verdict', 'unsure').select('meeting_id'))
      if (!changed.length) return { status: 409, body: { error: 'not_waiting' } }
      described.delete(meetingId)
      log('info', 'unsure_meeting_decided', { meetingId, verdict })
      const answer = { status: 200, body: { success: true } }
      return verdict === 'keep' ? { ...answer, finished: importSaved(meetingId) } : answer
    },
  }
}
