import type { CrmMeetingNote } from '@/lib/types'
import { type Row, rel, fetchRows, mapValues, updateRow, deleteRow } from './client'

const toMeeting = (r: Row): CrmMeetingNote => ({
  id: r.id as string,
  name: (r.name ?? null) as string | null,
  date: (r.date ?? null) as string | null,
  participants: (r.participants ?? null) as string | null,
  summary: (r.summary ?? null) as string | null,
  action_items: (r.action_items ?? null) as string | null,
  source: (r.source ?? null) as string | null,
  fireflies_transcript_id: (r.fireflies_transcript_id ?? null) as string | null,
  retailer: rel(r.company_id, r.company_name, { display_name: r.company_display_name ?? null, customer_status: r.company_customer_status ?? null, domain: r.company_domain ?? null }),
  department: rel(r.department_id, r.department_name),
  contact: rel(r.contact_id, r.contact_name, { email: r.contact_email ?? null }),
}) as unknown as CrmMeetingNote

const MEETING_MAP = { name: 'title', date: 'meeting_at', summary: 'body', retailer: 'company_id', department: 'department_id', contact: 'contact_id' }
const MEETING_RELS = ['retailer', 'department', 'contact']

export async function fetchMeetingNotes(limit = -1): Promise<CrmMeetingNote[]> {
  const rows = await fetchRows('crm_meeting_list', [{ col: 'date', asc: false }], limit)
  return rows.map(toMeeting)
}

export async function updateMeetingNote(id: string, values: Partial<CrmMeetingNote>) {
  await updateRow('meeting_note', id, mapValues(values as Row, MEETING_MAP, MEETING_RELS))
}

// Meeting notes have no inbound references, so removing one is a hard delete.
export async function deleteMeetingNote(id: string) {
  await deleteRow('meeting_note', id)
}
