import { supabase } from '@/lib/supabase'
import type { CrmMeetingNote } from '@/lib/types'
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

// Meeting notes have no inbound references, so removing one is a hard delete.
export async function deleteMeetingNote(id: string) {
  const query = supabase.schema('crm').from('meeting_note').delete().eq('id', id).select('id')
  await guardWrite('meeting_note', 'deleted', query)
}
