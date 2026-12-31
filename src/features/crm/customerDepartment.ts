/**
 * The one place that says how a customer and a department go together on a
 * contact or a meeting (issue #116). The business rule is owned by shared-db:
 * docs/business-rules/customers-contacts-and-organizations.md#contacts-and-departments
 *
 * A change holds ids and only the fields to save: a null means "clear this
 * field", a missing one means "leave it" (issue #39).
 */
import type { ComboOption } from '@/components/app/Combobox'
import { idOf, relatedName } from '@/features/crm/format'
import type { CrmDepartment, Retailer } from '@/lib/types'

export interface CustomerDepartmentLinks {
  retailer?: CrmDepartment['retailer']
  department?: string | { id: string; name: string | null } | null
}

export interface CustomerDepartmentChange {
  retailer?: string | null
  department?: string | null
}

/** Set the customer, and clear a department that does not belong to it. */
export function changeCustomer(
  record: CustomerDepartmentLinks,
  customerId: string,
  departments: readonly CrmDepartment[],
): CustomerDepartmentChange {
  const change: CustomerDepartmentChange = { retailer: customerId || null }
  const departmentId = idOf(record.department)
  if (departmentId) {
    const department = departments.find((d) => d.id === departmentId)
    if (!department || idOf(department.retailer) !== customerId) change.department = null
  }
  return change
}

/** Set the department, and fill in its customer when the record has none. Never replaces a customer. */
export function changeDepartment(
  record: CustomerDepartmentLinks,
  departmentId: string,
  departments: readonly CrmDepartment[],
): CustomerDepartmentChange {
  const change: CustomerDepartmentChange = { department: departmentId || null }
  const customerId = idOf(departments.find((d) => d.id === departmentId)?.retailer)
  if (customerId && !idOf(record.retailer)) change.retailer = customerId
  return change
}

/** The departments a record with this customer may choose; every department when it has no customer. */
export function departmentOptions(customerId: string, departments: readonly CrmDepartment[]): ComboOption[] {
  return departments
    .filter((d) => !customerId || idOf(d.retailer) === customerId)
    .map((d) => ({ value: d.id, label: d.name, hint: relatedName(d.retailer) }))
}

/** The same change with full records in place of ids, to show it before the list is refreshed. */
export function changeForDisplay(
  change: CustomerDepartmentChange,
  customerById: ReadonlyMap<string, Retailer>,
  departments: readonly CrmDepartment[],
): CustomerDepartmentLinks {
  const department = departments.find((d) => d.id === change.department) ?? null
  return {
    ...('department' in change ? { department } : {}),
    ...('retailer' in change
      ? { retailer: customerById.get(change.retailer ?? '') ?? department?.retailer ?? null }
      : {}),
  }
}
