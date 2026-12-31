import type { CrmNote } from '@/lib/types'
import { type Row, rel, fetchRows, mapValues, insertReturning, updateRow, deleteRow } from './client'

const toNote = (r: Row): CrmNote => ({
  id: r.id as string,
  title: (r.title ?? null) as string | null,
  body: (r.body ?? null) as string | null,
  action_items: (r.action_items ?? null) as string | null,
  source: (r.source ?? null) as string | null,
  fireflies_transcript_id: (r.fireflies_transcript_id ?? null) as string | null,
  retailer: rel(r.company_id, r.company_name, { display_name: r.company_display_name ?? null, domain: r.company_domain ?? null }),
  contact: rel(r.contact_id, r.contact_name, { email: r.contact_email ?? null }),
  opportunity: rel(r.opportunity_id, r.opportunity_name, { stage: r.opportunity_stage ?? null }),
  department: rel(r.department_id, r.department_name),
}) as unknown as CrmNote

const NOTE_MAP = { retailer: 'company_id', contact: 'contact_id', opportunity: 'opportunity_id', department: 'department_id' }
const NOTE_RELS = ['retailer', 'contact', 'opportunity', 'department']

export async function fetchNotes(limit = -1): Promise<CrmNote[]> {
  const rows = await fetchRows('crm_note_list', [{ col: 'created_at', asc: false }], limit)
  return rows.map(toNote)
}

export async function createNote(values: Partial<CrmNote>) {
  return insertReturning('note', mapValues(values as Row, NOTE_MAP, NOTE_RELS), 'crm_note_list', toNote)
}

export async function updateNote(id: string, values: Partial<CrmNote>) {
  await updateRow('note', id, mapValues(values as Row, NOTE_MAP, NOTE_RELS))
}

// Notes have no inbound references, so removing one is a hard delete.
export async function deleteNote(id: string) {
  await deleteRow('note', id)
}
