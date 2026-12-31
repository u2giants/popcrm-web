import type { Database } from '@/lib/database.types'
import { supabase } from '@/lib/supabase'

// ---------------------------------------------------------------------------
// CRM data access over the shared Supabase backend (see u2giants/shared-db).
//
//   • Reads go through the browser-safe `api.crm_*` views (security_invoker,
//     RLS-enforced, no raw email bodies / transcripts / ingest payloads).
//   • crm.* operational writes go directly to the `crm` schema tables (baseline
//     crm_write RLS lets sales/licensing/admin write them).
//   • Canonical company/contact (customer/contact) writes go through the guarded
//     api.crm_update_customer / api.crm_update_contact RPCs.
//
// View rows are flat (company_id + company_name, ...); topic adapters rebuild the
// nested {id, name} shapes the existing UI/types expect, so pages stay unchanged.
// Curated customers come from api.crm_customer_list. Email-domain triage
// comes from api.crm_ingested_domain_list and is promoted into customers only
// after human review — see fetchRetailers/fetchIngestedDomains.
// ---------------------------------------------------------------------------

type Views = Database['api']['Views']
type ApiView = keyof Views
export type ViewRow<V extends ApiView> = Views[V]['Row']
export type RpcRow<F extends keyof Database['api']['Functions']> =
  Database['api']['Functions'][F]['Returns'] extends readonly (infer R)[] ? R : never
type PagedView = { [V in ApiView]: 'id' extends keyof ViewRow<V> ? V : never }[ApiView]
type ViewColumn<V extends ApiView> = Extract<keyof ViewRow<V>, string>
type Order<V extends PagedView> = {
  col: V extends 'crm_contact_list' | 'crm_contact_segment_list'
    ? Exclude<ViewColumn<V>, 'name'>
    : ViewColumn<V>
  asc?: boolean
}

// Search and insert readbacks can have fewer fields than the full view.
export type ProjectedRow<R extends { id: string | null }, K extends keyof R = 'id'> =
  Pick<R, K | 'id'> & Partial<Omit<R, K | 'id'>>

export function requireId(id: string | null | undefined): string {
  if (!id) throw new Error('The database did not return a record ID.')
  return id
}

export function rel(id: string | null | undefined, name: string | null | undefined): { id: string; name: string | null } | null
export function rel<T extends object>(id: string | null | undefined, name: string | null | undefined, extra: T): ({ id: string; name: string | null } & T) | null
export function rel(id: string | null | undefined, name: string | null | undefined, extra?: object) {
  return id ? { id, name: name ?? null, ...extra } : null
}

// A relation value from the UI may arrive as an id string, a nested object, or null.
export function relId(value: unknown): string | null {
  if (typeof value === 'string') return value || null
  if (value && typeof value === 'object' && 'id' in value && typeof value.id === 'string') return value.id
  return null
}

export function optionalRelId(value: unknown): string | null | undefined {
  return value === undefined ? undefined : relId(value)
}

type QueryResult<T> = PromiseLike<{ data: T | null; error: unknown }>

export async function readRows<T>(query: QueryResult<T[]>): Promise<T[]> {
  return (await readData(query)) ?? []
}

export async function readData<T>(query: QueryResult<T>): Promise<T | null> {
  const { data, error } = await query
  if (error) throw error
  return data
}

export function firstRow<T>(data: T[] | T | null): T | undefined {
  return Array.isArray(data) ? data[0] : data ?? undefined
}

// PostgREST caps each response at 1,000 rows. Callers supply a stable order.
export async function fetchPages<T>(
  query: (from: number, to: number) => QueryResult<T[]>,
  limit = -1,
): Promise<T[]> {
  const pageSize = 1000
  const rows: T[] = []
  for (let from = 0; limit < 0 || from < limit; from += pageSize) {
    const length = limit < 0 ? pageSize : Math.min(pageSize, limit - from)
    const page = await readRows(query(from, from + length - 1))
    rows.push(...page.slice(0, length))
    if (page.length < length) break
  }
  return rows
}

export function fetchRows<V extends PagedView>(
  view: V,
  order: Order<NoInfer<V>>[],
  limit = -1,
) {
  return fetchViewColumns(view, '*', order, limit)
}

export function fetchViewColumns<V extends PagedView, C extends string>(
  view: V,
  columns: C,
  order: Order<NoInfer<V>>[] = [],
  limit = -1,
) {
  function query() {
    let request = supabase.schema('api').from(view).select(columns)
    for (const { col, asc = true } of order) request = request.order(col, { ascending: asc, nullsFirst: false })
    return request
  }

  if (limit >= 0) return readRows(query().limit(limit))
  // Issue #43: add a unique tiebreaker so pages don't repeat or omit rows.
  return fetchPages((from, to) => {
    const request = query()
    const ordered = order.some(({ col }) => col === 'id')
      ? request
      : request.order('id', { ascending: true, nullsFirst: false })
    return ordered.range(from, to)
  })
}

// "Feature not installed" detection, by explicit code only: 42P01 (undefined
// table), PGRST205 (table/view not in the schema cache), PGRST202 (function
// not found). Error *text* must never match (#58): an unrelated failure whose
// message happens to say "does not exist" used to read as "feature not
// installed", silently downgrading a real error into empty data.
export function isMissingApiObject(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code
  return code === '42P01' || code === 'PGRST205' || code === 'PGRST202'
}

// RPC args are typed optional (string | undefined); coerce null out.
export const arg = (value: string | null | undefined): string | undefined => value ?? undefined

export async function insertReturning<T>(
  insert: QueryResult<{ id: string }>,
  readBack: (id: string) => Promise<T>,
): Promise<T> {
  const { data, error } = await insert
  if (error) throw error
  return readBack(requireId(data?.id))
}

export async function guardWrite(
  table: keyof Database['crm']['Tables'],
  action: 'updated' | 'deleted',
  query: QueryResult<{ id: string }[]>,
): Promise<void> {
  // RLS can make a write touch zero rows while PostgREST reports success (#38).
  const { data, error } = await query
  if (error) throw error
  if (!data?.length) throw new Error(`No rows were ${action} in ${table} — your account may lack write permission for it.`)
}

/** Makes LIKE wildcards in typed text match themselves. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/** Quoted, so commas, dots and brackets in a pattern stay part of the text. */
export function ilikeAny<V extends ApiView>(columns: ViewColumn<V>[], ...patterns: string[]): string {
  return columns
    .flatMap((column) => patterns.map((p) => `${column}.ilike."${p.replace(/["\\]/g, (c) => `\\${c}`)}"`))
    .join(',')
}

export function count(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : value
  if (typeof n !== 'number') return 0
  return Number.isFinite(n) ? n : 0
}
