import type { Database } from '@/lib/database.types'
import { supabase } from '@/lib/supabase'
import type { CrmNote } from '@/lib/types'
import { requireId, type ViewRow, type ProjectedRow, rel, fetchRows, insertReturning, optionalRelId, guardWrite } from './client'

const toNote = (r: ProjectedRow<ViewRow<'crm_note_list'>>): CrmNote => ({
  id: requireId(r.id),
  title: r.title ?? null,
  body: r.body ?? null,
  action_items: r.action_items ?? null,
  source: r.source ?? null,
  fireflies_transcript_id: r.fireflies_transcript_id ?? null,
  retailer: rel(r.company_id, r.company_name, { display_name: null, domain: null }),
  contact: rel(r.contact_id, r.contact_name, { email: r.contact_email ?? null }),
  opportunity: rel(r.opportunity_id, r.opportunity_name, { stage: r.opportunity_stage ?? null }),
  department: rel(r.department_id, r.department_name),
})

export async function fetchNotes(limit = -1): Promise<CrmNote[]> {
  const rows = await fetchRows('crm_note_list', [{ col: 'created_at', asc: false }], limit)
  return rows.map(toNote)
}

export async function createNote(values: Partial<CrmNote>) {
  const payload = writeValues(values)
  const query = supabase.schema('crm').from('note').insert(payload).select('id').single()
  return insertReturning(query, async (id) => {
    const { data, error } = await supabase.schema('api').from('crm_note_list').select('*').eq('id', id).maybeSingle()
    if (error) throw error
    return toNote(data ?? { ...payload, id })
  })
}

function writeValues(values: Partial<CrmNote>): Database['crm']['Tables']['note']['Update'] {
  return {
    id: values.id,
    title: values.title,
    body: values.body,
    action_items: values.action_items,
    source: values.source,
    fireflies_transcript_id: values.fireflies_transcript_id,
    company_id: optionalRelId(values.retailer),
    contact_id: optionalRelId(values.contact),
    opportunity_id: optionalRelId(values.opportunity),
    department_id: optionalRelId(values.department),
  }
}

export async function updateNote(id: string, values: Partial<CrmNote>) {
  const query = supabase.schema('crm').from('note').update(writeValues(values)).eq('id', id).select('id')
  await guardWrite('note', 'updated', query)
}

// Notes have no inbound references, so removing one is a hard delete.
export async function deleteNote(id: string) {
  const query = supabase.schema('crm').from('note').delete().eq('id', id).select('id')
  await guardWrite('note', 'deleted', query)
}
