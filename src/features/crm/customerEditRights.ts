import { useAuth } from '@/auth/auth'

// Company rules library, Customers, contacts and organizations → Who may add and
// change customers and contacts in CRM. Everyone else sees the same records
// without the edit controls. This only decides which controls a screen offers;
// the database decides what is saved.
const CUSTOMER_EDITOR_ROLES = ['administrator', 'sales', 'sales_assistant']

export function canEditCustomers(user: { roles?: string[] } | null | undefined): boolean {
  return (user?.roles ?? []).some((role) => CUSTOMER_EDITOR_ROLES.includes(role))
}

/** Reads the effective user, so "view as" shows what that person sees. */
export function useCanEditCustomers(): boolean {
  return canEditCustomers(useAuth().user)
}
