/**
 * @vitest-environment happy-dom
 *
 * Issue #105: one changed contact must not make a browser download every
 * contact again, and a list must never stay silently wrong. These tests run the
 * real hooks, refresh map and api layer over a fake database, so they count the
 * requests a browser would make.
 */
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
type Request = { view: string; ids: string[] | null; from: number }

const db = vi.hoisted(() => ({
  contacts: [] as Row[],
  archived: [] as string[],
  requests: [] as Request[],
  /** Called as each contact request is sent; may delay its answer or fail it. */
  onRequest: null as null | ((request: Request) => Promise<void> | void),
  rpc: null as null | ((name: string, args: Row) => unknown),
}))

vi.mock('@/lib/supabase', () => {
  const from = (view: string) => {
    const eq: [string, unknown][] = []
    let ids: string[] | null = null
    let first = 0
    let last = 999
    const builder: Row = {}
    for (const name of ['select', 'order', 'not', 'limit']) builder[name] = () => builder
    builder.eq = (column: string, value: unknown) => {
      if (column === 'id') ids = [value as string]
      eq.push([column, value])
      return builder
    }
    builder.in = (_column: string, values: string[]) => { ids = values; return builder }
    builder.maybeSingle = async () => {
      const { data, error } = await answer()
      return { data: data?.[0] ?? null, error }
    }
    builder.range = (start: number, end: number) => { first = start; last = end; return builder }
    const answer = async () => {
      if (view === 'contact_ext') return { data: db.archived.slice(0, 100).map((contact_id) => ({ contact_id })), error: null }
      if (!view.startsWith('crm_contact_') || view === 'crm_contact_segment_counts') return { data: [], error: null }
      const request = { view, ids, from: first }
      db.requests.push(request)
      // The database answers with what it holds now, however late the answer arrives.
      const rows = db.contacts
        .filter((row) => !db.archived.includes(row.id as string) && (!ids || ids.includes(row.id as string)))
        .filter((row) => eq.every(([column, value]) => row[column] === value))
        .slice(first, last + 1)
      try {
        await db.onRequest?.(request)
      } catch (error) {
        return { data: null, error }
      }
      return { data: rows, error: null }
    }
    builder.then = (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) => answer().then(resolve, reject)
    return builder
  }
  const rpc = async (name: string, args: Row) => {
    try {
      return { data: db.rpc?.(name, args) ?? null, error: null }
    } catch (error) {
      return { data: null, error }
    }
  }
  return { supabase: { schema: () => ({ from, rpc }) } }
})

const { refreshAfter, refreshAfterContacts, refreshAfterLiveContacts, runBatch } = await import('./cacheMap')
const { liveContactChanges, MOST_CONTACTS_READ_BY_ID } = await import('./contactLists')
const queries = await import('./queries')
const { crmKeys } = await import('./queryKeys')

const TOTAL = 9_000
const id = (n: number) => `c${String(n).padStart(5, '0')}`
const contact = (n: number, over: Row = {}): Row => ({
  id: id(n), name: `Person ${n}`, email: `p${n}@shop.example`, company_id: null, department_id: null, crm_segment: 'triage', ...over,
})
const change = (n: number, over: Row) => {
  db.contacts = db.contacts.map((row) => (row.id === id(n) ? { ...row, ...over } : row))
}

let queryClient: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)

/** A browser with the All tab's list open, and the Triage and Dept. Contacts lists too. */
async function openLists() {
  const view = renderHook(
    () => ({
      all: queries.useAllContactsQuery(),
      triage: queries.useContactSegmentQuery('triage'),
      department: queries.useContactSegmentQuery('department'),
      update: queries.useUpdateContactMutation(),
      create: queries.useCreateContactMutation(),
      archive: queries.useArchiveContactMutation(),
    }),
    { wrapper },
  )
  await waitFor(() => {
    for (const list of ['all', 'triage', 'department'] as const) expect(view.result.current[list].isSuccess).toBe(true)
  })
  const names = (list: 'all' | 'triage' | 'department') => (view.result.current[list].data ?? []).map((row) => row.name)
  // A hook redraws only for values that were read, as a page reads its rows.
  names('all'); names('triage'); names('department')
  db.requests = []
  return { view, names, now: () => view.result.current }
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)))
const readsById = () => db.requests.filter((request) => request.ids)
const listPages = () => db.requests.filter((request) => !request.ids)

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  db.contacts = [1, 2, 3, 5].map((n) => contact(n))
  db.archived = []
  db.requests = []
  db.onRequest = null
  db.rpc = null
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
})

afterEach(() => {
  cleanup()
  queryClient.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('requests for one changed contact, with 9,000 contacts', () => {
  const open = async () => {
    db.contacts = Array.from({ length: TOTAL }, (_, n) => contact(n))
    const view = renderHook(() => ({ all: queries.useAllContactsQuery(), update: queries.useUpdateContactMutation() }), { wrapper })
    await waitFor(() => expect(view.result.current.all.data).toHaveLength(TOTAL))
    db.requests = []
    return view
  }

  it('before: the full refresh reads every page', async () => {
    const view = await open()
    act(() => refreshAfter(queryClient, 'contact'))
    await waitFor(() => expect(view.result.current.all.isFetching).toBe(false))
    expect(listPages()).toHaveLength(10)
  })

  it('after: the browser that saved it reads one contact', async () => {
    const view = await open()
    db.rpc = () => change(8_500, { name: 'New Name' })
    act(() => view.result.current.update.mutate({ id: id(8_500), values: { name: 'New Name' } }))
    await waitFor(() => expect(view.result.current.all.data?.[8_500]?.name).toBe('New Name'))
    await settle()
    expect(db.requests).toEqual([{ view: 'crm_contact_segment_list', ids: [id(8_500)], from: 0 }])
  })

  it('after: a browser that is told about it reads one contact', async () => {
    const view = await open()
    change(8_500, { name: 'New Name' })
    act(() => refreshAfterLiveContacts(queryClient, [id(8_500)]))
    await waitFor(() => expect(view.result.current.all.data?.[8_500]?.name).toBe('New Name'))
    await settle()
    expect(db.requests).toEqual([{ view: 'crm_contact_segment_list', ids: [id(8_500)], from: 0 }])
  })
})

describe('what happens to a changed contact', () => {
  it('an edit replaces it in every list and leaves the others alone', async () => {
    const { names, now } = await openLists()
    const untouched = now().all.data?.[0]
    change(2, { name: 'Renamed' })
    act(() => refreshAfterContacts(queryClient, [id(2)]))
    await settle()
    expect(names('all')).toEqual(['Person 1', 'Renamed', 'Person 3', 'Person 5'])
    expect(names('triage')).toEqual(['Person 1', 'Renamed', 'Person 3', 'Person 5'])
    expect(now().all.data?.[0]).toBe(untouched)
    expect(listPages()).toEqual([])
  })

  it('a new contact is added in the order the database uses', async () => {
    const { names, now } = await openLists()
    db.rpc = (name) => {
      if (name !== 'crm_create_contact') return null
      db.contacts.push(contact(4))
      return id(4)
    }
    act(() => now().create.mutate({ name: 'Person 4' }))
    await waitFor(() => expect(names('all')).toEqual(['Person 1', 'Person 2', 'Person 3', 'Person 4', 'Person 5']))
    expect(names('department')).toEqual([])
    expect(listPages()).toEqual([])
  })

  it('a create that failed reloads the lists, because it names no contact', async () => {
    const { now } = await openLists()
    db.rpc = (name) => { if (name === 'crm_create_contact') throw new Error('connection lost') }
    act(() => now().create.mutate({ name: 'Person 4' }))
    await waitFor(() => expect(listPages()).toHaveLength(3))
  })

  it('an archived contact is taken out', async () => {
    const { names, now } = await openLists()
    db.rpc = (name) => { if (name === 'crm_archive_contact') db.archived = [id(3)] }
    act(() => now().archive.mutate(id(3)))
    await waitFor(() => expect(names('all')).toEqual(['Person 1', 'Person 2', 'Person 5']))
    expect(names('triage')).toEqual(['Person 1', 'Person 2', 'Person 5'])
    expect(listPages()).toEqual([])
  })

  it.each(['deleted', 'hidden from this person'])('a contact that is %s is taken out', async () => {
    const { names } = await openLists()
    db.contacts = db.contacts.filter((row) => row.id !== id(1))
    act(() => refreshAfterLiveContacts(queryClient, [id(1)]))
    await waitFor(() => expect(names('all')).toEqual(['Person 2', 'Person 3', 'Person 5']))
    expect(listPages()).toEqual([])
  })

  it('a changed link moves it to the list the database names', async () => {
    const { names } = await openLists()
    change(2, { crm_segment: 'department', company_id: 'x', company_name: 'Harbor', department_id: 'd', department_name: 'Bath' })
    act(() => refreshAfterLiveContacts(queryClient, [id(2)]))
    await waitFor(() => expect(names('department')).toEqual(['Person 2']))
    expect(names('triage')).toEqual(['Person 1', 'Person 3', 'Person 5'])
    expect(names('all')).toHaveLength(4)
    expect(listPages()).toEqual([])
  })

  it('a merge made elsewhere names only the kept contact, and the dropped one goes too', async () => {
    const { names } = await openLists()
    change(2, { phone: '555-0100' })
    db.archived = [id(3)]
    act(() => refreshAfterLiveContacts(queryClient, [id(2)]))
    await waitFor(() => expect(names('all')).toEqual(['Person 1', 'Person 2', 'Person 5']))
    expect(listPages()).toEqual([])
  })
})

describe('many changes', () => {
  it('a bulk job makes one read when it ends', async () => {
    const { names } = await openLists()
    await act(() =>
      runBatch(async () => {
        for (const n of [1, 2, 3]) {
          change(n, { name: `Bulk ${n}` })
          refreshAfterContacts(queryClient, [id(n)])
        }
        expect(db.requests).toEqual([])
      }),
    )
    await waitFor(() => expect(names('all')).toEqual(['Bulk 1', 'Bulk 2', 'Bulk 3', 'Person 5']))
    expect(db.requests).toHaveLength(1)
    expect(readsById()[0]?.ids).toEqual([id(1), id(2), id(3)])
  })

  it.each([
    [MOST_CONTACTS_READ_BY_ID, 1, 0],
    [MOST_CONTACTS_READ_BY_ID + 1, 0, 3],
  ])('%i changes make %i read by id and %i full loads', async (count, byId, full) => {
    await openLists()
    act(() => refreshAfterLiveContacts(queryClient, Array.from({ length: count }, (_, n) => id(n))))
    await settle()
    expect(readsById()).toHaveLength(byId)
    expect(listPages()).toHaveLength(full)
  })

  it('a job that also asks for the full lists loads them once, with no extra read', async () => {
    await openLists()
    await act(() =>
      runBatch(async () => {
        refreshAfterContacts(queryClient, [id(1)])
        refreshAfter(queryClient, 'contact')
      }),
    )
    await settle()
    expect(readsById()).toEqual([])
    expect(listPages()).toHaveLength(3)
  })

  it('a slow older answer never replaces a newer one', async () => {
    const { names } = await openLists()
    let release!: () => void
    db.onRequest = () => {
      db.onRequest = null
      return new Promise<void>((resolve) => { release = resolve })
    }
    change(1, { name: 'First' })
    act(() => refreshAfterContacts(queryClient, [id(1)]))
    await settle()
    change(1, { name: 'Second' })
    act(() => refreshAfterLiveContacts(queryClient, [id(1)]))
    await settle()
    expect(db.requests).toHaveLength(1)
    release()
    await waitFor(() => expect(names('all')[0]).toBe('Second'))
    await settle()
    expect(names('all')[0]).toBe('Second')
  })
})

describe('when a list cannot be trusted, it loads in full', () => {
  it('after a failed read', async () => {
    const { names } = await openLists()
    change(1, { name: 'Renamed' })
    db.onRequest = (request) => { if (request.ids) throw new Error('offline') }
    act(() => refreshAfterLiveContacts(queryClient, [id(1)]))
    await waitFor(() => expect(names('all')[0]).toBe('Renamed'))
    expect(listPages()).toHaveLength(3)
  })

  it('when more contacts were archived than are read', async () => {
    const { names } = await openLists()
    // Contact 5 is the oldest of the hundred, and contact 3 is older still.
    db.archived = [...Array.from({ length: 99 }, (_, n) => id(1_000 + n)), id(5), id(3)]
    act(() => refreshAfterLiveContacts(queryClient, [id(1)]))
    await waitFor(() => expect(names('all')).toEqual(['Person 1', 'Person 2']))
  })

  it('when an instant edit stopped its load', async () => {
    const { names, now } = await openLists()
    // Someone else's change is on its way in when this person edits another contact.
    change(5, { name: 'Changed elsewhere' })
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    db.onRequest = (request) => (request.ids ? undefined : held)
    act(() => refreshAfter(queryClient, 'contact'))
    await settle()
    db.onRequest = null
    db.rpc = () => change(1, { name: 'Mine' })
    act(() => now().update.mutate({ id: id(1), values: { name: 'Mine' }, display: { name: 'Mine' } }))
    await waitFor(() => expect(names('all')).toEqual(['Mine', 'Person 2', 'Person 3', 'Changed elsewhere']))
    release()
  })

  it('when it holds only part of the contacts', async () => {
    const { result } = renderHook(() => queries.useAllContactsQuery(2), { wrapper })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    db.requests = []
    act(() => refreshAfterLiveContacts(queryClient, [id(1)]))
    await waitFor(() => expect(listPages()).toHaveLength(1))
    expect(readsById()).toEqual([])
  })
})

describe('list state', () => {
  it('a contact changed while the list loads is read again afterwards', async () => {
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    db.onRequest = (request) => (request.ids ? undefined : held)
    const { result } = renderHook(() => queries.useAllContactsQuery(), { wrapper })
    await settle()
    // The page was read before this change.
    change(1, { name: 'Renamed' })
    act(() => refreshAfterLiveContacts(queryClient, [id(1)]))
    await settle()
    release()
    await waitFor(() => expect(result.current.data?.[0]?.name).toBe('Renamed'))
    expect(listPages()).toHaveLength(1)
  })

  it('keeps its age and its old mark, so the normal reload still comes', async () => {
    const { names } = await openLists()
    act(() => refreshAfter(queryClient, 'department'))
    const before = queryClient.getQueryState(crmKeys.allContacts())
    change(1, { name: 'Renamed' })
    act(() => refreshAfterLiveContacts(queryClient, [id(1)]))
    await waitFor(() => expect(names('all')[0]).toBe('Renamed'))
    const after = queryClient.getQueryState(crmKeys.allContacts())
    expect(after?.isInvalidated).toBe(true)
    expect(after?.dataUpdatedAt).toBe(before?.dataUpdatedAt)
    expect(listPages()).toEqual([])
  })

  it('no request is made when no full list was opened', async () => {
    act(() => refreshAfterLiveContacts(queryClient, [id(1)]))
    await settle()
    expect(db.requests).toEqual([])
  })
})

describe('which contacts a live message touches', () => {
  const message = (table: string, eventType: string, row: object, commit = 't1', errors: unknown = null) => ({
    table, eventType, commit_timestamp: commit, errors,
    new: eventType === 'DELETE' ? {} : row, old: eventType === 'DELETE' ? row : {},
  })

  it.each([
    ['a changed contact', [message('contact', 'UPDATE', { id: 'k1' })], ['k1']],
    ['a deleted contact', [message('contact', 'DELETE', { id: 'k1' })], ['k1']],
    ['a changed link', [message('contact_company', 'UPDATE', { id: 'link', contact_id: 'k1' })], ['k1']],
    ['one save announced by two tables',
      [message('contact', 'UPDATE', { id: 'k1' }), message('contact_company', 'INSERT', { id: 'link', contact_id: 'k1' })], ['k1']],
    ['a link deleted with its contact change',
      [message('contact', 'UPDATE', { id: 'k1' }), message('contact_company', 'DELETE', { id: 'link' })], ['k1']],
    ['a link deleted on its own', [message('contact_company', 'DELETE', { id: 'link' })], null],
    ['a link deleted in another transaction',
      [message('contact', 'UPDATE', { id: 'k1' }), message('contact_company', 'DELETE', { id: 'link' }, 't2')], null],
    ['a message without an id', [message('contact', 'UPDATE', {})], null],
    ['a message with an error', [message('contact', 'UPDATE', { id: 'k1' }, 't1', ['Error 401'])], null],
  ])('%s', (_what, messages, expected) => {
    const changes = liveContactChanges()
    messages.forEach((m) => changes.add(m))
    expect(changes.take()).toEqual(expected)
    // The next group starts empty.
    expect(changes.take()).toEqual([])
  })
})
