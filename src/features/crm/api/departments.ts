import { jsonObject } from '@/lib/json'
import type { Database } from '@/lib/database.types'
import { supabase } from '@/lib/supabase'
import type { CrmDepartment } from '@/lib/types'
import { requireId, type ViewRow, type ProjectedRow, count, rel, fetchRows, insertReturning, optionalRelId, guardWrite } from './client'

const toDepartment = (r: ProjectedRow<ViewRow<'crm_department_list'>>): CrmDepartment => ({
  id: requireId(r.id),
  name: r.name ?? '',
  category: r.category ?? null,
  division: r.division ?? null,
  active: r.active ?? null,
  retailer: rel(r.company_id, r.company_name, { display_name: null, domain: null }),
  primary_contact: rel(r.primary_contact_id, r.primary_contact_name, { email: r.primary_contact_email ?? null }),
})

export async function fetchDepartments(limit = -1): Promise<CrmDepartment[]> {
  const rows = await fetchRows('crm_department_list', [{ col: 'name' }], limit)
  return rows.map(toDepartment)
}

function writeValues(values: Partial<CrmDepartment>): Database['crm']['Tables']['department']['Update'] {
  const companyId = optionalRelId(values.retailer)
  if (companyId === null) throw new Error('A department needs a customer.')
  if (values.active === null) throw new Error('Set whether the department is active.')
  return {
    id: values.id,
    name: values.name ?? undefined,
    category: values.category,
    division: values.division,
    company_id: companyId,
    primary_contact_id: optionalRelId(values.primary_contact),
    is_active: values.active,
  }
}

export async function updateDepartment(id: string, values: Partial<CrmDepartment>) {
  const query = supabase.schema('crm').from('department').update(writeValues(values)).eq('id', id).select('id')
  await guardWrite('department', 'updated', query)
}

export async function createDepartment(values: Partial<CrmDepartment>) {
  const fields = writeValues(values)
  const { company_id } = fields
  const { name } = values
  if (!company_id || name == null) throw new Error('A department needs a customer and name.')
  const payload = { ...fields, company_id, name }
  const query = supabase.schema('crm').from('department').insert(payload).select('id').single()
  return insertReturning(query, async (id) => {
    const { data, error } = await supabase.schema('api').from('crm_department_list').select('*').eq('id', id).maybeSingle()
    if (error) throw error
    return toDepartment(data ?? { ...payload, id })
  })
}

const DEPARTMENT_REFERENCE_LABELS = {
  contacts: 'contact',
  programs: 'program',
  emails: 'email',
  meetings: 'meeting',
  notes: 'note',
  tasks: 'task',
} as const

export type DepartmentReferenceCounts = Record<keyof typeof DEPARTMENT_REFERENCE_LABELS, number>

/** Thrown by deleteDepartment when the department is still referenced; carries the exact counts. */
export class DepartmentInUseError extends Error {
  readonly counts: DepartmentReferenceCounts
  constructor(counts: DepartmentReferenceCounts) {
    super('Department is still referenced by other records')
    this.name = 'DepartmentInUseError'
    this.counts = counts
  }
}

/** Human sentence listing the non-zero counts, e.g. "3 emails and 1 contact". */
export function departmentUseSummary(counts: DepartmentReferenceCounts): string {
  const parts = (Object.keys(DEPARTMENT_REFERENCE_LABELS) as (keyof DepartmentReferenceCounts)[])
    .filter((key) => counts[key] > 0)
    .map((key) => `${counts[key].toLocaleString()} ${DEPARTMENT_REFERENCE_LABELS[key]}${counts[key] === 1 ? '' : 's'}`)
  if (!parts.length) return 'This department is still in use.'
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]
  return `Still referenced by ${list}. Reassign those records to another department first.`
}

/** The counts the database sends with its refusal, or null when they cannot be read. */
function departmentCounts(details: string): DepartmentReferenceCounts | null {
  try {
    const parsed: unknown = JSON.parse(details)
    const raw = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {}
    const keys = Object.keys(DEPARTMENT_REFERENCE_LABELS) as (keyof DepartmentReferenceCounts)[]
    return Object.fromEntries(keys.map((key) => [key, count(raw[key])])) as DepartmentReferenceCounts
  } catch {
    return null
  }
}

// The database checks for use and deletes in one step (issue #104), so a record
// filed under the department meanwhile can never lose it silently.
export async function deleteDepartment(id: string) {
  const { error } = await supabase.schema('api').rpc('crm_delete_department', { p_department_id: id })
  if (!error) return
  const counts = error.code === '23503' ? departmentCounts(error.details) : null
  throw counts ? new DepartmentInUseError(counts) : error
}

/** Renames a division on every department and program, archived ones included: all or none (issue #104). */
export async function renameDivision(from: string, to: string): Promise<{ departments: number; programs: number }> {
  const { data, error } = await supabase.schema('api').rpc('crm_rename_division', { p_from: from, p_to: to })
  if (error) throw error
  const changed = jsonObject(data)
  return { departments: count(changed.departments), programs: count(changed.programs) }
}
