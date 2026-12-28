import { useAuth } from '@/auth/auth'

// Owner's ruling: Data Admin and the admin-only settings are for administrators.
// This only decides which screens and controls are offered; the database decides
// what is saved. It reads the effective user, so "view as" shows what that person sees.
export function isAdministrator(user: { roles?: string[] } | null | undefined): boolean {
  return (user?.roles ?? []).includes('administrator')
}

/** Reads the effective user, so "view as" shows what that person sees. */
export function useIsEffectiveAdmin(): boolean {
  return isAdministrator(useAuth().user)
}
