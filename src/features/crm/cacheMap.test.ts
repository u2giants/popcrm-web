/**
 * @vitest-environment happy-dom
 *
 * Issue #103: one map decides which lists refresh after a change.
 */
import { createElement, type ReactNode } from 'react'
import { QueryClient, QueryClientProvider, type QueryKey } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from './api'
import { AFFECTED_BY, LOAD_WHEN_NEXT_OPENED, NOT_REFRESHED, refreshAfter, type RecordType } from './cacheMap'
import * as queries from './queries'
import { crmFamilies, crmKeys, type QueryFamily } from './queryKeys'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('./api')

const families = Object.keys(crmFamilies) as QueryFamily[]
const startsWith = (key: QueryKey, start: QueryKey) => start.every((part, i) => key[i] === part)
const familyOf = (key: QueryKey) => families.find((family) => startsWith(key, crmFamilies[family]))

let queryClient: QueryClient

function run<T>(hook: () => T) {
  return renderHook(hook, {
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(QueryClientProvider, { client: queryClient }, children),
  })
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })))
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

type AnyHook = (...args: unknown[]) => unknown
type AnyMutation = { mutate: (vars: unknown) => void; isSuccess: boolean }
const hooksEnding = (ending: RegExp) =>
  Object.entries(queries).filter(([name]) => name.startsWith('use') && ending.test(name)) as unknown as [string, AnyHook][]

describe('the map', () => {
  it('covers every family, or says why not', () => {
    const covered = new Set(Object.values(AFFECTED_BY).flat())
    for (const family of families) {
      expect(covered.has(family) !== family in NOT_REFRESHED, family).toBe(true)
    }
  })

  it('every refreshed key is one a query actually loads, and every loaded key is in a family', () => {
    const args: Record<string, unknown[]> = {
      useCustomerSegmentQuery: ['all'],
      useContactSegmentQuery: ['triage'],
      useEmailsForQuery: [{ companyId: 'c1' }, 6],
      useEmailStagePageQuery: ['all', 50, 0],
      useCustomerMergePreviewsQuery: ['c1', ['c2']],
    }
    for (const [name, hook] of hooksEnding(/(Query|Health)$/)) run(() => hook(...(args[name] ?? [])))
    const loaded = queryClient.getQueryCache().getAll().map((query) => query.queryKey)
    // The search box loads its own list, outside queries.ts.
    loaded.push(crmKeys.commandSearch('term'))

    expect(loaded.filter((key) => !familyOf(key))).toEqual([])
    expect(families.filter((family) => !loaded.some((key) => familyOf(key) === family))).toEqual([])
  })

  it('only lets a list wait when the record affects it', () => {
    for (const [type, waiting] of Object.entries(LOAD_WHEN_NEXT_OPENED)) {
      expect(AFFECTED_BY[type as RecordType]).toEqual(expect.arrayContaining([...waiting]))
    }
  })
})

describe('refreshAfter', () => {
  it('refreshes each list once, however many records show it', () => {
    const refresh = vi.spyOn(queryClient, 'invalidateQueries')
    refreshAfter(queryClient, 'task', 'meeting', 'department')
    const keys = refresh.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey))
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).toContain(JSON.stringify(crmFamilies.overviewCounts))
  })

  it('a department change marks the full contact list old without downloading it', async () => {
    vi.mocked(api.fetchAllContacts).mockResolvedValue([])
    const { result } = run(() => queries.useAllContactsQuery(-1))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    act(() => refreshAfter(queryClient, 'department'))
    expect(queryClient.getQueryState(crmKeys.allContacts(-1))?.isInvalidated).toBe(true)
    expect(api.fetchAllContacts).toHaveBeenCalledTimes(1)

    // The next screen to open the list loads it.
    run(() => queries.useAllContactsQuery(-1))
    await waitFor(() => expect(api.fetchAllContacts).toHaveBeenCalledTimes(2))
  })

  it('downloads the full contact list when a contact changed too', async () => {
    vi.mocked(api.fetchAllContacts).mockResolvedValue([])
    const { result } = run(() => queries.useAllContactsQuery(-1))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    act(() => refreshAfter(queryClient, 'contact', 'department'))
    await waitFor(() => expect(api.fetchAllContacts).toHaveBeenCalledTimes(2))
  })
})

describe('local edits', () => {
  // A load paused by an instant edit starts again only on this refresh (#113).
  it.each(hooksEnding(/Mutation$/))('%s reloads every list it edits at once', async (_name, hook) => {
    const pause = vi.spyOn(queryClient, 'cancelQueries')
    const refresh = vi.spyOn(queryClient, 'invalidateQueries')
    const { result } = run(() => hook() as AnyMutation)
    act(() => result.current.mutate({ id: 'r1', values: {}, display: {}, stage: 'CLOSED' }))
    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    expect(refresh).toHaveBeenCalled()
    const reloaded = refresh.mock.calls.filter(([f]) => f?.refetchType !== 'none').map(([f]) => f?.queryKey ?? [])
    for (const [filters] of pause.mock.calls) {
      const key = filters?.queryKey ?? []
      expect(reloaded.some((start) => startsWith(key, start)), JSON.stringify(key)).toBe(true)
    }
  })

  it("refreshes a customer's emails after rerouting", async () => {
    vi.mocked(api.fetchEmailsFor).mockResolvedValue({ rows: [], total: 0 })
    const { result } = run(() => ({
      emails: queries.useEmailsForQuery({ companyId: 'c1' }, 6),
      edit: queries.useUpdateEmailMutation(),
    }))
    await waitFor(() => expect(result.current.emails.total).toBe(0))

    act(() => result.current.edit.mutate({ id: 'e1', values: {} }))
    await waitFor(() => expect(api.fetchEmailsFor).toHaveBeenCalledTimes(2))
  })

  it('refreshes customer counts after creating a contact', async () => {
    vi.mocked(api.fetchCustomerCounts).mockResolvedValue(new Map())
    const { result } = run(() => ({
      counts: queries.useCustomerCountsQuery(),
      create: queries.useCreateContactMutation(),
    }))
    await waitFor(() => expect(result.current.counts.isSuccess).toBe(true))

    act(() => result.current.create.mutate({ name: 'Test Person' } as Parameters<typeof api.createContact>[0]))
    await waitFor(() => expect(api.fetchCustomerCounts).toHaveBeenCalledTimes(2))
  })
})
