import { supabase } from '@/lib/supabase'
import type { CrmMeetingNote } from '@/lib/types'
import { buildCrmWorkerUrl } from '@/lib/workerUrl'
import { requireId, type ViewRow, rel, fetchRows, optionalRelId, guardWrite } from './client'

const toMeeting = (r: ViewRow<'crm_meeting_list'>): CrmMeetingNote => ({
  id: requireId(r.id),
  name: r.name ?? null,
  date: r.date ?? null,
  participants: r.participants ?? null,
  summary: r.summary ?? null,
  action_items: r.action_items ?? null,
  source: r.source ?? null,
  fireflies_transcript_id: r.fireflies_transcript_id ?? null,
  retailer: rel(r.company_id, r.company_name, { display_name: null, customer_status: r.company_customer_status ?? null, domain: null }),
  department: rel(r.department_id, r.department_name),
  contact: rel(r.contact_id, r.contact_name, { email: r.contact_email ?? null }),
})

export async function fetchMeetingNotes(limit = -1): Promise<CrmMeetingNote[]> {
  const rows = await fetchRows('crm_meeting_list', [{ col: 'date', asc: false }], limit)
  return rows.map(toMeeting)
}

export async function updateMeetingNote(id: string, values: Partial<CrmMeetingNote>) {
  const query = supabase.schema('crm').from('meeting_note').update({
    id: values.id,
    participants: values.participants,
    action_items: values.action_items,
    source: values.source,
    fireflies_transcript_id: values.fireflies_transcript_id,
    title: values.name,
    meeting_at: values.date,
    body: values.summary,
    company_id: optionalRelId(values.retailer),
    department_id: optionalRelId(values.department),
    contact_id: optionalRelId(values.contact),
  }).eq('id', id).select('id')
  await guardWrite('meeting_note', 'updated', query)
}

/** A meeting that is not in the CRM until a person decides (issue #178). */
export interface UnsureMeeting {
  id: string
  title: string | null
  date: string | null
  participants: string
  reason: string
}

export type MeetingDecision = 'keep' | 'leave_out'

// The worker answers this, not the database: the title, date and participants
// are only in Fireflies, and only the worker can read it.
async function unsureMeetingsRequest(answer?: { meetingId: string; verdict: MeetingDecision }): Promise<Response> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  const response = await fetch(buildCrmWorkerUrl('/s/unsure-meetings'), {
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    signal: AbortSignal.timeout(60_000),
    ...(answer ? { method: 'POST', body: JSON.stringify(answer) } : {}),
  })
  if (response.status === 409) throw new Error('Somebody has already decided about this meeting.')
  if (response.status === 403) throw new Error('Your account may not decide about meetings.')
  if (!response.ok) throw new Error(`The unsure meetings request failed: ${response.status}`)
  return response
}

/** The newest ones, and how many there are in all. */
export async function fetchUnsureMeetings() {
  return (await unsureMeetingsRequest()).json() as Promise<{ total: number; meetings: UnsureMeeting[] }>
}

export async function decideMeeting(meetingId: string, verdict: MeetingDecision): Promise<void> {
  await unsureMeetingsRequest({ meetingId, verdict })
}

// Meeting notes have no inbound references, so removing one is a hard delete.
export async function deleteMeetingNote(id: string) {
  const query = supabase.schema('crm').from('meeting_note').delete().eq('id', id).select('id')
  await guardWrite('meeting_note', 'deleted', query)
}
