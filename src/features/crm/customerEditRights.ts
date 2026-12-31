import { useAuth } from '@/auth/auth'

// Company rules library, Customers, contacts and organizations → Who may add and
// change customers and contacts in CRM (2026-12-24, updated 2026-12-28):
// administrators, sales and sales assistants may add/edit customers and contacts,
// merge contacts, and mark contacts defunct. Archiving (deleting) a contact stays
// limited to administrators and sales only. Licensing may also create or change a
// department, and create a program, archive it or change its stage. These helpers
// only decide which controls a screen offers; the database decides what is saved.
const CUSTOMER_EDITOR_ROLES = ['administrator', 'sales', 'sales_assistant']
const CONTACT_ARCHIVER_ROLES = ['administrator', 'sales']
const DEPARTMENT_AND_PROGRAM_EDITOR_ROLES = [...CUSTOMER_EDITOR_ROLES, 'licensing']

export function canEditCustomers(user: { roles?: string[] } | null | undefined): boolean {
  return (user?.roles ?? []).some((role) => CUSTOMER_EDITOR_ROLES.includes(role))
}

export function canArchiveContacts(user: { roles?: string[] } | null | undefined): boolean {
  return (user?.roles ?? []).some((role) => CONTACT_ARCHIVER_ROLES.includes(role))
}

export function canEditDepartmentsAndPrograms(user: { roles?: string[] } | null | undefined): boolean {
  return (user?.roles ?? []).some((role) => DEPARTMENT_AND_PROGRAM_EDITOR_ROLES.includes(role))
}

/** Reads the effective user, so "view as" shows what that person sees. */
export function useCanEditCustomers(): boolean {
  return canEditCustomers(useAuth().user)
}

/** Reads the effective user, so "view as" shows what that person sees. */
export function useCanArchiveContacts(): boolean {
  return canArchiveContacts(useAuth().user)
}

/** Reads the effective user, so "view as" shows what that person sees. */
export function useCanEditDepartmentsAndPrograms(): boolean {
  return canEditDepartmentsAndPrograms(useAuth().user)
}
