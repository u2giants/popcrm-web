import type { CrmTask } from '@/lib/types'
import { type Row, rel, fetchRows, mapValues, insertReturning, updateRow, deleteRow } from './client'

const toTask = (r: Row): CrmTask => ({
  id: r.id as string,
  title: (r.title ?? null) as string | null,
  body: (r.body ?? null) as string | null,
  status: (r.status ?? null) as string | null,
  due_at: (r.due_at ?? null) as string | null,
  retailer: rel(r.company_id, r.company_name, { display_name: r.company_display_name ?? null, domain: r.company_domain ?? null }),
  contact: rel(r.contact_id, r.contact_name, { email: r.contact_email ?? null }),
  opportunity: rel(r.opportunity_id, r.opportunity_name, { stage: r.opportunity_stage ?? null }),
  department: rel(r.department_id, r.department_name),
  assignee: r.assignee_profile_id
    ? { id: r.assignee_profile_id as string, name: (r.assignee_name ?? null) as string | null, email: (r.assignee_email ?? null) as string | null }
    : null,
}) as unknown as CrmTask

const TASK_MAP = { retailer: 'company_id', contact: 'contact_id', opportunity: 'opportunity_id', department: 'department_id', assignee: 'assignee_profile_id' }
const TASK_RELS = ['retailer', 'contact', 'opportunity', 'department', 'assignee']

export async function fetchTasks(limit = -1): Promise<CrmTask[]> {
  const rows = await fetchRows('crm_task_list', [{ col: 'status' }, { col: 'due_at' }], limit)
  return rows.map(toTask)
}

export async function createTask(values: Partial<CrmTask>) {
  return insertReturning('task', mapValues(values as Row, TASK_MAP, TASK_RELS), 'crm_task_list', toTask)
}

export async function updateTask(id: string, values: Partial<CrmTask>) {
  await updateRow('task', id, mapValues(values as Row, TASK_MAP, TASK_RELS))
}

// Tasks have no inbound references, so removing one is a hard delete.
export async function deleteTask(id: string) {
  await deleteRow('task', id)
}
