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
import { AFFECTED_BY, LOAD_WHEN_NEXT_OPENED, NOT_REFRESHED, refreshAfter, refreshAfterLiveChange, refreshEverything, runBatch, showInContactLists, WAIT_AFTER_LIVE_CHANGE, type RecordType } from './cacheMap'
import { fakeContact, fakeCustomer, fakeDepartment } from '@/test/renderPage'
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
    for (const [type, waiting] of [LOAD_WHEN_NEXT_OPENED, WAIT_AFTER_LIVE_CHANGE].flatMap((lists) => Object.entries(lists))) {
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

describe('runBatch (issue #119)', () => {
  const refreshes = () => {
    const calls = vi.spyOn(queryClient, 'invalidateQueries').mock.calls
    return (family: QueryFamily) =>
      calls.filter(([f]) => f?.queryKey === crmFamilies[family]).map(([f]) => f?.refetchType ?? 'now')
  }
  function startJob() {
    let end!: () => void
    const ended = runBatch(() => new Promise<void>((resolve) => { end = resolve }))
    return { end: () => { end(); return ended } }
  }

  it('a single edit refreshes immediately', () => {
    const seen = refreshes()
    refreshAfter(queryClient, 'email')
    expect(seen('emails')).toEqual(['now'])
  })

  it('refreshes each list once, when the job ends', async () => {
    const seen = refreshes()
    const result = await runBatch(async () => {
      for (let i = 0; i < 20; i++) refreshAfter(queryClient, 'email')
      expect(seen('emails')).toEqual([])
      return 'done'
    })
    expect(result).toBe('done')
    for (const family of AFFECTED_BY.email) expect(seen(family), family).toEqual(['now'])
  })

  it('a list asked both to reload and to wait reloads, in either order', async () => {
    const seen = refreshes()
    await runBatch(async () => {
      refreshAfter(queryClient, 'department') // the full contact list may wait
      refreshAfter(queryClient, 'contact') // and here it may not
      refreshAfterLiveChange(queryClient, 'contact') // departments may wait
    })
    expect(seen('allContacts')).toEqual(['now'])
    expect(seen('departments')).toEqual(['now'])

    await runBatch(async () => refreshAfter(queryClient, 'department'))
    expect(seen('allContacts')).toEqual(['now', 'none'])
  })

  it('a failed job does not leave refreshes paused', async () => {
    const seen = refreshes()
    await expect(
      runBatch(async () => {
        refreshAfter(queryClient, 'note')
        throw new Error('stopped')
      }),
    ).rejects.toThrow('stopped')
    expect(seen('notes')).toEqual(['now'])

    refreshAfter(queryClient, 'note')
    expect(seen('notes')).toEqual(['now', 'now'])
  })

  it('overlapping jobs refresh after the last one', async () => {
    const seen = refreshes()
    const first = startJob()
    const second = startJob()
    refreshAfter(queryClient, 'note')
    await first.end()
    expect(seen('notes')).toEqual([])
    refreshAfter(queryClient, 'task')
    await second.end()
    expect(seen('notes')).toEqual(['now'])
    expect(seen('tasks')).toEqual(['now'])
  })

  it('a save that never returns does not hold refreshes for ever', async () => {
    vi.useFakeTimers()
    try {
      const seen = refreshes()
      const stuck = startJob()
      refreshAfter(queryClient, 'note')
      vi.advanceTimersByTime(20_000)
      refreshAfter(queryClient, 'note')
      expect(seen('notes')).toEqual([])
      // Counted from the first held refresh, not the latest.
      vi.advanceTimersByTime(10_000)
      expect(seen('notes')).toEqual(['now'])

      // It goes on collecting, and sends again.
      refreshAfter(queryClient, 'note')
      refreshAfter(queryClient, 'note')
      expect(seen('notes')).toEqual(['now'])
      vi.advanceTimersByTime(30_000)
      expect(seen('notes')).toEqual(['now', 'now'])

      // A job that ends normally leaves no timer behind.
      refreshAfter(queryClient, 'note')
      expect(vi.getTimerCount()).toBe(1)
      await stuck.end()
      expect(seen('notes')).toEqual(['now', 'now', 'now'])
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a new customer or a merge still refreshes everything at once', async () => {
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const running = startJob()
    refreshEverything(queryClient)
    expect(invalidate).toHaveBeenCalledWith({ queryKey: crmKeys.all })
    await running.end()
  })
})

describe('names in an open contact list', () => {
  const contacts = [
    fakeContact({ id: 'k1', name: 'Dana Reed', customer: fakeCustomer({ id: 'c1', name: 'Harbor Goods' }), department: fakeDepartment({ id: 'd1', name: 'Bedding' }) }),
    fakeContact({ id: 'k2', name: 'Sam Fox' }),
  ]

  function openLists() {
    vi.mocked(api.fetchAllContacts).mockResolvedValue(contacts)
    vi.mocked(api.fetchContactSegment).mockResolvedValue(contacts)
    return run(() => ({
      all: queries.useAllContactsQuery(-1),
      segment: queries.useContactSegmentQuery('department', -1),
      customer: queries.useUpdateCustomerMutation(),
      department: queries.useUpdateDepartmentMutation(),
    }))
  }

  it.each([
    { edit: 'department', id: 'd1', values: { name: 'Bed and Bath' }, shown: { department: { id: 'd1', name: 'Bed and Bath' } } },
    { edit: 'customer', id: 'c1', values: { display_name: 'Harbor' }, shown: { customer: { id: 'c1', name: 'Harbor Goods', display_name: 'Harbor' } } },
  ] as const)('a saved $edit name shows with no request, and the list stays marked old', async ({ edit, id, values, shown }) => {
    const { result } = openLists()
    await waitFor(() => expect(result.current.all.isSuccess && result.current.segment.isSuccess).toBe(true))

    act(() => result.current[edit].mutate({ id, values }))
    await waitFor(() => expect(result.current.all.data?.[0]).toMatchObject(shown))
    expect(result.current.segment.data?.[0]).toMatchObject(shown)
    expect(result.current.all.data?.[1]).toBe(contacts[1])
    await waitFor(() => expect(queryClient.getQueryState(crmKeys.allContacts(-1))?.isInvalidated).toBe(true))
    expect(api.fetchAllContacts).toHaveBeenCalledTimes(1)
    expect(api.fetchContactSegment).toHaveBeenCalledTimes(1)
  })

  it('a failed save changes no name', async () => {
    const { result } = openLists()
    await waitFor(() => expect(result.current.all.isSuccess).toBe(true))
    vi.mocked(api.updateDepartment).mockRejectedValue(new Error('refused'))

    act(() => result.current.department.mutate({ id: 'd1', values: { name: 'Bed and Bath' } }))
    await waitFor(() => expect(result.current.department.isError).toBe(true))
    expect(result.current.all.data).toBe(contacts)
  })

  it('an edit to something contacts do not show leaves the lists alone', async () => {
    const { result } = openLists()
    await waitFor(() => expect(result.current.all.isSuccess && result.current.segment.isSuccess).toBe(true))
    const write = vi.spyOn(queryClient, 'setQueryData')

    showInContactLists(queryClient, 'department', 'd1', { division: 'Home', name: undefined })
    showInContactLists(queryClient, 'department', 'd1', { name: 'Bedding' })
    showInContactLists(queryClient, 'department', 'd9', { name: 'Elsewhere' })
    expect(write).not.toHaveBeenCalled()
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
      // One contact is put into these; a load that was stopped starts again
      // (contactLists.test.tsx, "when an instant edit stopped its load").
      if (key === crmFamilies.allContacts || key === crmFamilies.contactSegment) continue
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
