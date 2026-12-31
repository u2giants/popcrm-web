import { supabase } from '@/lib/supabase'
import type { Json } from '@/lib/database.types'
import { jsonObject, jsonString } from '@/lib/json'
import type { AdminUserSummary } from '@/lib/types'

// Admin-only data access for Settings → People, Customer assignments and
// Access history. Every call goes through an api.crm_admin_* security-definer
// function that hard-gates on the administrator role server-side; the browser
// gating in SettingsPage is presentation only.

export interface AdminRole {
  slug: string
  name: string
  description: string | null
}

export interface AdminUser {
  id: string
  email: string | null
  display_name: string | null
  avatar_url: string | null
  status: string
  created_at: string | null
  last_sign_in_at: string | null
  roles: string[]
  apps: string[]
  crm_access: boolean
  department_count: number
}

export interface AccessEvent {
  at: string
  kind: 'role' | 'app'
  action: 'granted' | 'revoked'
  value: string
  profile_id: string
  profile_name: string | null
  actor_name: string | null
}

// A department at a customer. Salespeople are assigned per department, not
// per customer (owner rule, 2026-10-26).
export interface AssignableDepartment {
  id: string
  name: string
  division: string | null
  category: string | null
  status: string | null
  is_active: boolean
  customer_id: string
  customer_name: string
  customer_display_name: string | null
  customer_status: string | null
  salesperson_profile_id: string | null
  secondary_salesperson_profile_id: string | null
}

function strings(value: Json | undefined): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []
}

function list(value: Json): Json[] {
  return Array.isArray(value) ? value : []
}

function requiredString(value: Json | undefined): string {
  const text = jsonString(value)
  if (text === null) throw new Error('The admin API returned an incomplete record.')
  return text
}

function toUserSummary(data: Json): AdminUserSummary {
  const row = jsonObject(data)
  return {
    id: requiredString(row.id),
    email: jsonString(row.email),
    display_name: jsonString(row.display_name),
    avatar_url: jsonString(row.avatar_url),
    status: jsonString(row.status),
    roles: strings(row.roles),
    apps: strings(row.apps),
    crm_access: Boolean(row.crm_access),
  }
}

function toAdminUser(data: Json): AdminUser {
  const row = jsonObject(data)
  const summary = toUserSummary(data)
  return {
    ...summary,
    status: summary.status ?? 'active',
    created_at: jsonString(row.created_at),
    last_sign_in_at: jsonString(row.last_sign_in_at),
    department_count: Number(row.department_count ?? 0),
  }
}

async function rpcData<T>(query: PromiseLike<{ data: T | null; error: unknown }>): Promise<T | null> {
  const { data, error } = await query
  if (error) throw error
  return data
}

export async function fetchAdminRoles(): Promise<AdminRole[]> {
  const data = await rpcData(supabase.schema('api').rpc('crm_admin_role_list', {}))
  return list(data).map((entry) => {
    const row = jsonObject(entry)
    const slug = requiredString(row.slug)
    return { slug, name: jsonString(row.name) ?? slug, description: jsonString(row.description) }
  })
}

export async function fetchAdminUsers(): Promise<AdminUser[]> {
  const data = await rpcData(supabase.schema('api').rpc('crm_admin_user_directory', {}))
  return list(data).map(toAdminUser)
}

export async function setUserRoles(profileId: string, roles: string[]): Promise<AdminUser> {
  return toAdminUser(await rpcData(supabase.schema('api').rpc('crm_admin_set_user_roles', {
    p_profile_id: profileId, p_roles: roles,
  })))
}

export async function setUserAppAccess(profileId: string, app: string, enabled: boolean): Promise<AdminUser> {
  return toAdminUser(await rpcData(supabase.schema('api').rpc('crm_admin_set_app_access', {
    p_profile_id: profileId, p_app: app, p_enabled: enabled,
  })))
}

export async function setUserStatus(profileId: string, status: 'active' | 'inactive'): Promise<AdminUser> {
  return toAdminUser(await rpcData(supabase.schema('api').rpc('crm_admin_set_user_status', {
    p_profile_id: profileId, p_status: status,
  })))
}

// Sets both salesperson slots for every listed department in one call.
export async function setDepartmentSalespeople(departmentIds: string[], profileIds: string[]): Promise<number> {
  return Number(await rpcData(supabase.schema('api').rpc('crm_admin_set_department_salespeople', {
    p_department_ids: departmentIds, p_profile_ids: profileIds,
  })))
}

export async function fetchAccessHistory(limit = 200): Promise<AccessEvent[]> {
  const data = await rpcData(supabase.schema('api').rpc('crm_admin_access_history', { p_limit: limit }))
  return list(data).map((entry) => {
    const { at, kind, action, value, profile_id, profile_name, actor_name } = jsonObject(entry)
    if ((kind !== 'role' && kind !== 'app') || (action !== 'granted' && action !== 'revoked')) {
      throw new Error('The admin API returned an invalid access history event.')
    }
    return {
      at: requiredString(at), kind, action, value: requiredString(value),
      profile_id: requiredString(profile_id),
      profile_name: jsonString(profile_name),
      actor_name: jsonString(actor_name),
    }
  })
}

export async function fetchDepartmentAssignments(): Promise<AssignableDepartment[]> {
  const data = await rpcData(supabase.schema('api').rpc('crm_admin_department_assignments', {}))
  return list(data).map((entry) => {
    const row = jsonObject(entry)
    return {
      id: requiredString(row.id),
      name: requiredString(row.name),
      division: jsonString(row.division),
      category: jsonString(row.category),
      status: jsonString(row.status),
      is_active: Boolean(row.is_active),
      customer_id: requiredString(row.customer_id),
      customer_name: requiredString(row.customer_name),
      customer_display_name: jsonString(row.customer_display_name),
      customer_status: jsonString(row.customer_status),
      salesperson_profile_id: jsonString(row.salesperson_profile_id),
      secondary_salesperson_profile_id: jsonString(row.secondary_salesperson_profile_id),
    }
  })
}

// The server restricts this list to administrators.
export async function fetchAdminUserList(): Promise<AdminUserSummary[]> {
  const data = await rpcData(supabase.schema('api').rpc('crm_admin_user_list'))
  return list(data).map(toUserSummary)
}
