import { supabase } from '@/lib/supabase'
import type { CrmDepartment } from '@/lib/types'
import { count, type Row, rel, fetchRows, mapValues, insertReturning, updateRow } from './client'

const toDepartment = (r: Row): CrmDepartment => ({
  id: r.id as string,
  name: (r.name ?? null) as unknown as string,
  category: (r.category ?? null) as string | null,
  division: (r.division ?? null) as string | null,
  active: (r.active ?? null) as boolean | null,
  retailer: rel(r.company_id, r.company_name, { display_name: r.company_display_name ?? null, domain: r.company_domain ?? null }),
  primary_buyer: rel(r.primary_contact_id, r.primary_contact_name, { email: r.primary_contact_email ?? null }),
}) as unknown as CrmDepartment

const DEPT_MAP = { retailer: 'company_id', primary_buyer: 'primary_contact_id', active: 'is_active', sort: 'sort_order' }
const DEPT_RELS = ['retailer', 'primary_buyer']

export async function fetchDepartments(limit = -1): Promise<CrmDepartment[]> {
  const rows = await fetchRows('crm_department_list', [{ col: 'name' }], limit)
  return rows.map(toDepartment)
}

export async function updateDepartment(id: string, values: Partial<CrmDepartment>) {
  await updateRow('department', id, mapValues(values as Row, DEPT_MAP, DEPT_RELS))
}

export async function createDepartment(values: Partial<CrmDepartment>) {
  return insertReturning('department', mapValues(values as Row, DEPT_MAP, DEPT_RELS), 'crm_department_list', toDepartment)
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
    const raw = JSON.parse(details) as Row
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
  const changed = data as Row
  return { departments: count(changed.departments), programs: count(changed.programs) }
}
