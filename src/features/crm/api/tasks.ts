import type { Database } from '@/lib/database.types'
import { supabase } from '@/lib/supabase'
import type { CrmTask } from '@/lib/types'
import { requireId, type ViewRow, type ProjectedRow, rel, fetchRows, insertReturning, optionalRelId, guardWrite } from './client'

const toTask = (r: ProjectedRow<ViewRow<'crm_task_list'>>): CrmTask => ({
  id: requireId(r.id),
  title: r.title ?? null,
  body: r.body ?? null,
  status: r.status ?? null,
  due_at: r.due_at ?? null,
  retailer: rel(r.company_id, r.company_name, { display_name: null, domain: null }),
  contact: rel(r.contact_id, r.contact_name, { email: r.contact_email ?? null }),
  opportunity: rel(r.opportunity_id, r.opportunity_name, { stage: r.opportunity_stage ?? null }),
  department: rel(r.department_id, r.department_name),
  assignee: r.assignee_profile_id
    ? { id: r.assignee_profile_id, name: r.assignee_name ?? null, email: r.assignee_email ?? null }
    : null,
})

export async function fetchTasks(limit = -1): Promise<CrmTask[]> {
  const rows = await fetchRows('crm_task_list', [{ col: 'status' }, { col: 'due_at' }], limit)
  return rows.map(toTask)
}

export async function createTask(values: Partial<CrmTask>) {
  const { title } = values
  if (title == null) throw new Error('A task needs a title.')
  const payload = { ...writeValues(values), title }
  const query = supabase.schema('crm').from('task').insert(payload).select('id').single()
  return insertReturning(query, async (id) => {
    const { data, error } = await supabase.schema('api').from('crm_task_list').select('*').eq('id', id).maybeSingle()
    if (error) throw error
    return toTask(data ?? { ...payload, id })
  })
}

function writeValues(values: Partial<CrmTask>): Database['crm']['Tables']['task']['Update'] {
  if (values.title === null) throw new Error('A task needs a title.')
  if (values.status === null) throw new Error('A task needs a status.')
  return {
    id: values.id,
    title: values.title,
    body: values.body,
    status: values.status,
    due_at: values.due_at,
    company_id: optionalRelId(values.retailer),
    contact_id: optionalRelId(values.contact),
    opportunity_id: optionalRelId(values.opportunity),
    department_id: optionalRelId(values.department),
    assignee_profile_id: optionalRelId(values.assignee),
  }
}

export async function updateTask(id: string, values: Partial<CrmTask>) {
  const query = supabase.schema('crm').from('task').update(writeValues(values)).eq('id', id).select('id')
  await guardWrite('task', 'updated', query)
}

// Tasks have no inbound references, so removing one is a hard delete.
export async function deleteTask(id: string) {
  const query = supabase.schema('crm').from('task').delete().eq('id', id).select('id')
  await guardWrite('task', 'deleted', query)
}
