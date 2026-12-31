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

export type Row = Record<string, unknown>
export type Order = { col: string; asc?: boolean }

// Helpers with dynamic table/view/function names below use the untyped
// surface; every statically named call goes through the typed client.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const anyDb = supabase as any

// Build a nested relation object ({id, name, ...extra}) or null when no id.
export function rel(id: unknown, name: unknown, extra: Row = {}): Row | null {
  return id ? { id: id as string, name: (name ?? null) as string | null, ...extra } : null
}

// A relation value from the UI may arrive as an id string, a nested object, or null.
export function relId(value: unknown): string | null {
  if (!value) return null
  if (typeof value === 'string') return value
  if (typeof value === 'object' && 'id' in (value as Row)) return ((value as Row).id as string) ?? null
  return null
}

// Stable pagination (issue #43): Postgres returns rows in any order unless the
// query pins one, so .range() pages can silently skip or repeat records. Every
// paged read appends `id` ascending as the final order key — here, inside the
// shared helpers, so callers cannot forget. Views read through these helpers
// must therefore expose an `id` column (see src/lib/database.types.ts).
function withIdTiebreaker(order: Order[]): Order[] {
  return order.some((o) => o.col === 'id') ? order : [...order, { col: 'id' }]
}

// Page through an API view to preserve the old fetch-all behavior.
async function fetchAllRows(view: string, order: Order[] = []): Promise<Row[]> {
  const PAGE = 1000
  const out: Row[] = []
  let from = 0
  for (;;) {
    let q = anyDb.schema("api").from(view).select('*').range(from, from + PAGE - 1)
    for (const o of withIdTiebreaker(order)) q = q.order(o.col, { ascending: o.asc ?? true, nullsFirst: false })
    const { data, error } = await q
    if (error) throw error
    const rows = (data ?? []) as Row[]
    out.push(...rows)
    if (rows.length < PAGE) break
    from += PAGE
  }
  return out
}

// Same explicit paging as fetchAllRows, but for a narrowed column list.
// PostgREST enforces a server-side row ceiling (db-max-rows): a select with no
// range silently returns only the first page, so an unbounded read MUST page.
export async function fetchAllColumns(view: string, columns: string, order: Order[] = []): Promise<Row[]> {
  const PAGE = 1000
  const out: Row[] = []
  let from = 0
  for (;;) {
    let q = anyDb.schema('api').from(view).select(columns).range(from, from + PAGE - 1)
    for (const o of withIdTiebreaker(order)) q = q.order(o.col, { ascending: o.asc ?? true, nullsFirst: false })
    const { data, error } = await q
    if (error) throw error
    const rows = (data ?? []) as Row[]
    out.push(...rows)
    if (rows.length < PAGE) break
    from += PAGE
  }
  return out
}

export async function fetchRows(view: string, order: Order[] = [], limit?: number): Promise<Row[]> {
  if (limit === undefined || limit < 0) return fetchAllRows(view, order)
  let q = anyDb.schema("api").from(view).select('*').limit(limit)
  for (const o of order) q = q.order(o.col, { ascending: o.asc ?? true, nullsFirst: false })
  const { data, error } = await q
  if (error) throw error
  return (data ?? []) as Row[]
}

export async function fetchRowsEq(view: string, column: string, value: string, order: Order[] = [], limit?: number): Promise<Row[]> {
  const PAGE = 1000
  const out: Row[] = []
  let from = 0
  for (;;) {
    const cappedEnd = limit !== undefined && limit >= 0 ? Math.min(from + PAGE - 1, limit - 1) : from + PAGE - 1
    let q = anyDb.schema("api").from(view).select('*').eq(column, value).range(from, cappedEnd)
    for (const o of withIdTiebreaker(order)) q = q.order(o.col, { ascending: o.asc ?? true, nullsFirst: false })
    const { data, error } = await q
    if (error) throw error
    const rows = (data ?? []) as Row[]
    out.push(...rows)
    if (rows.length < PAGE || (limit !== undefined && limit >= 0 && out.length >= limit)) break
    from += PAGE
  }
  return limit !== undefined && limit >= 0 ? out.slice(0, limit) : out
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

// Rename UI keys to columns (handles relation id coercion); drop undefined.
export function mapValues(values: Row, map: Record<string, string>, relations: string[]): Row {
  const out: Row = {}
  for (const [key, raw] of Object.entries(values)) {
    if (raw === undefined) continue
    const col = map[key] ?? key
    out[col] = relations.includes(key) ? relId(raw) : raw
  }
  return out
}

// RPC args are typed optional (string | undefined); coerce null/undefined out.
export const arg = (x: unknown): string | undefined => (x === null || x === undefined ? undefined : (x as string))

export async function insertReturning<T>(
  table: string,
  payload: Row,
  view: string,
  adapt: (r: Row) => T,
): Promise<T> {
  const { data, error } = await anyDb.schema("crm").from(table).insert(payload).select("id").single()
  if (error) throw error
  const id = data.id as string
  const back = await anyDb.schema("api").from(view).select("*").eq("id", id).maybeSingle()
  if (back.error) throw back.error
  return adapt((back.data ?? { id, ...payload }) as Row)
}

export async function updateRow(table: string, id: string, payload: Row): Promise<void> {
  // Ask for the updated row back: an RLS policy that blocks the writer makes
  // the PATCH touch zero rows and still return success, which would let the
  // UI report a save that never happened (seen 2026-11-05 with a role-less
  // user editing email routing). An empty result is surfaced as an error.
  const { data, error } = await anyDb.schema("crm").from(table).update(payload).eq("id", id).select("id")
  if (error) throw error
  if (!data || data.length === 0) throw new Error(`No rows were updated in ${table} — your account may lack write permission for it.`)
}

export async function deleteRow(table: string, id: string): Promise<void> {
  // Same guard as updateRow, for DELETE: an RLS policy that blocks the writer
  // makes the DELETE touch zero rows and still return success, which would let
  // the UI report a removal that never happened (issue #38). An empty result
  // is surfaced as an error. setContactDefunct(…, null) deliberately does not
  // use this: clearing a defunct row that no longer exists is a success.
  const { data, error } = await anyDb.schema("crm").from(table).delete().eq("id", id).select("id")
  if (error) throw error
  if (!data || data.length === 0) throw new Error(`No rows were deleted in ${table} — your account may lack write permission for it.`)
}

/** Makes LIKE wildcards in typed text match themselves. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/** Quoted, so commas, dots and brackets in a pattern stay part of the text. */
export function ilikeAny(columns: string[], ...patterns: string[]): string {
  return columns
    .flatMap((column) => patterns.map((p) => `${column}.ilike."${p.replace(/["\\]/g, (c) => `\\${c}`)}"`))
    .join(',')
}

export function count(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : (value as number)
  return Number.isFinite(n) ? n : 0
}

export async function overviewRows(fn: string, args?: Row): Promise<Row[]> {
  const { data, error } = await anyDb.schema('api').rpc(fn, args ?? {})
  if (error) throw error
  return (Array.isArray(data) ? data : data ? [data] : []) as Row[]
}
