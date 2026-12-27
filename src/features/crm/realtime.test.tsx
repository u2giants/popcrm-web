/**
 * @vitest-environment happy-dom
 *
 * Issue #114: live refresh groups quick changes and stops when staff leave.
 * Issue #103: which lists a live change refreshes comes from cacheMap.ts.
 * Issue #138: lost live updates are reported once, and lists catch up afterwards.
 * Issue #124: Email Routing refreshes from live changes, and polls slowly only while they arrive.
 */
import { act, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '@/features/crm/api'
import { relatedName } from '@/features/crm/format'
import { reportError } from '@/lib/report'
import { fakeContact, fakeDepartment, mockCrmData, renderPage } from '@/test/renderPage'
import {
  useAllContactsQuery,
  useDepartmentsQuery,
  useEmailsForQuery,
  useEmailStageCountsQuery,
  useEmailStagePageQuery,
  useNotesQuery,
} from './queries'
import { runBatch } from './cacheMap'
import { LIVE_POLL_MS } from './liveUpdates'
import { useCrmRealtimeInvalidation } from './realtime'
import { itemAt } from '@/test/itemAt'

type Listener = { event: string; filter: { schema: string; table: string }; notify: (change: object) => void }

const live = vi.hoisted(() => ({
  listeners: [] as Listener[],
  channel: { on: vi.fn(), subscribe: vi.fn() },
  removeChannel: vi.fn(),
  setAuth: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  supabase: { channel: () => live.channel, removeChannel: live.removeChannel, realtime: { setAuth: live.setAuth } },
}))
vi.mock('@/features/crm/api')
vi.mock('@/lib/report')

/** The app shell with two open lists. `signedIn` is what switches live refresh on. */
function Shell({ signedIn }: { signedIn: boolean }) {
  useCrmRealtimeInvalidation(signedIn)
  useNotesQuery(-1)
  useDepartmentsQuery(-1)
  return null
}

/** Report one changed row, as the database would. */
function change(table: string, row: object = {}, eventType = 'UPDATE') {
  const matches = live.listeners.filter((l) => l.filter.table === table)
  expect(matches).toHaveLength(1)
  const rows = eventType === 'DELETE' ? { new: {}, old: row } : { new: row, old: {} }
  itemAt(matches, 0).notify({ table, eventType, errors: null, ...rows })
}

/** Report the state of the live connection, as the Supabase client would. */
function connection(status: string, error?: Error) {
  const report = live.channel.subscribe.mock.calls.at(-1)![0] as (status: string, error?: Error) => void
  report(status, error)
}

/** Say whether database changes are being sent, as the live service does after connecting. */
function databaseChanges(status: 'ok' | 'error') {
  live.listeners.find((l) => l.event === 'system')!.notify({ extension: 'postgres_changes', status })
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const noteLoads = () => vi.mocked(api.fetchNotes).mock.calls.length
const departmentLoads = () => vi.mocked(api.fetchDepartments).mock.calls.length

beforeEach(() => {
  vi.useFakeTimers()
  live.listeners.length = 0
  live.channel.on.mockImplementation((event: string, filter: Listener['filter'], notify: Listener['notify']) => {
    live.listeners.push({ event, filter, notify })
    return live.channel
  })
  mockCrmData({})
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useCrmRealtimeInvalidation', () => {
  it('several quick changes cause one refresh', async () => {
    renderPage(<Shell signedIn />)
    await advance(0)
    expect(live.channel.subscribe).toHaveBeenCalledTimes(1)
    expect(noteLoads()).toBe(1)

    for (let i = 0; i < 5; i++) {
      change('note')
      await advance(200)
    }
    // Still arriving: nothing has been refreshed yet.
    expect(noteLoads()).toBe(1)

    await advance(5_000)
    expect(noteLoads()).toBe(2)
    // Only the list that changed is loaded again.
    expect(departmentLoads()).toBe(1)
  })

  it('live updates during a job are applied at the end', async () => {
    renderPage(<Shell signedIn />)
    await advance(0)

    let end!: () => void
    const job = runBatch(() => new Promise<void>((resolve) => { end = resolve }))
    change('note')
    await advance(5_000)
    expect(noteLoads()).toBe(1)

    end()
    await job
    await advance(0)
    expect(noteLoads()).toBe(2)
  })

  it('changes to two lists refresh both', async () => {
    renderPage(<Shell signedIn />)
    await advance(0)

    change('note')
    change('department')
    await advance(5_000)

    // Once for the note, and once because notes show their department's name.
    expect(noteLoads()).toBe(3)
    expect(departmentLoads()).toBe(2)
  })

  it('a burst of email changes refreshes the email lists, panel emails and stage counts once', async () => {
    vi.mocked(api.fetchEmailStagePage).mockResolvedValue([])
    vi.mocked(api.fetchEmailsFor).mockResolvedValue({ rows: [], total: 0 })
    vi.mocked(api.fetchEmailStageCounts).mockResolvedValue({} as Awaited<ReturnType<typeof api.fetchEmailStageCounts>>)
    function EmailLists() {
      useCrmRealtimeInvalidation(true)
      useEmailStagePageQuery('all', 50, 0)
      useEmailsForQuery({ companyId: 'c1' }, 6)
      useEmailStageCountsQuery()
      return null
    }
    renderPage(<EmailLists />)
    await advance(0)

    for (let i = 0; i < 5; i++) {
      change('email_message')
      await advance(200)
    }
    await advance(5_000)
    expect(api.fetchEmailStagePage).toHaveBeenCalledTimes(2)
    expect(api.fetchEmailsFor).toHaveBeenCalledTimes(2)
    expect(api.fetchEmailStageCounts).toHaveBeenCalledTimes(2)
  })

  describe('with Email Routing open', () => {
    const countLoads = () => vi.mocked(api.fetchEmailStageCounts).mock.calls.length
    const pageLoads = () => vi.mocked(api.fetchEmailStagePage).mock.calls.length
    function EmailRouting() {
      useCrmRealtimeInvalidation(true)
      useEmailStagePageQuery('all', 50, 0)
      useEmailStageCountsQuery()
      return null
    }
    /** Loads of the counts while `ms` pass; the page list must keep step. */
    async function loadsDuring(ms: number) {
      const before = countLoads()
      await advance(ms)
      expect(pageLoads()).toBe(countLoads())
      return countLoads() - before
    }

    beforeEach(async () => {
      vi.mocked(api.fetchEmailStagePage).mockResolvedValue([])
      vi.mocked(api.fetchEmailStageCounts).mockResolvedValue({} as Awaited<ReturnType<typeof api.fetchEmailStageCounts>>)
      renderPage(<EmailRouting />)
      await advance(0)
    })

    it('an email event refreshes the stage counts', async () => {
      change('email_message')
      expect(await loadsDuring(1_300)).toBe(1)
    })

    it('a burst of events refreshes at a bounded rate', async () => {
      // Closer together than the pause it waits for, then further apart.
      for (const gap of [500, 1_500]) {
        const before = countLoads()
        for (let ms = 0; ms < 30_000; ms += gap) {
          change('email_message')
          await advance(gap)
        }
        const loads = countLoads() - before
        expect(loads).toBeGreaterThanOrEqual(2)
        expect(loads).toBeLessThanOrEqual(4)
        await advance(11_000)
      }
    })

    it('refreshes once after reconnecting', async () => {
      connection('SUBSCRIBED')
      databaseChanges('ok')
      connection('CHANNEL_ERROR', new Error('socket closed'))
      expect(await loadsDuring(5_000)).toBe(0)
      const before = countLoads()
      connection('SUBSCRIBED')
      databaseChanges('ok')
      await advance(5_000)
      expect(countLoads()).toBe(before + 1)
    })

    it('polls at the safety-net interval without live events', async () => {
      // Never connected: as often as before.
      expect(await loadsDuring(90_000)).toBe(2)
      // Connected, but the database has not said it is sending changes.
      connection('SUBSCRIBED')
      expect(await loadsDuring(90_000)).toBe(2)
      // Sending: one more quick load, for a change made just before, then only the safety net.
      databaseChanges('ok')
      expect(await loadsDuring(45_000)).toBe(1)
      expect(await loadsDuring(LIVE_POLL_MS - 1_000)).toBe(0)
      expect(await loadsDuring(1_000)).toBe(1)
    })

    it.each([
      ['the connection drops', () => connection('CHANNEL_ERROR', new Error('socket closed'))],
      ['the service closes it', () => connection('CLOSED')],
      ['the database stops sending changes', () => databaseChanges('error')],
    ])('polls quickly again when %s', async (_what, stop) => {
      connection('SUBSCRIBED')
      databaseChanges('ok')
      await advance(45_000)
      expect(await loadsDuring(100_000)).toBe(0)
      act(stop)
      expect(await loadsDuring(45_000)).toBe(1)
      expect(await loadsDuring(45_000)).toBe(1)
    })
  })

  describe('with a full contact list open', () => {
    const names = () => screen.getByRole('list').textContent
    function ContactList() {
      useCrmRealtimeInvalidation(true)
      useDepartmentsQuery(-1)
      const contacts = useAllContactsQuery(-1).data ?? []
      return <ul>{contacts.map((c) => <li key={c.id}>{relatedName(c.department)};</li>)}</ul>
    }

    beforeEach(async () => {
      const bedding = fakeDepartment({ id: 'd1', name: 'Bedding' })
      const lighting = fakeDepartment({ id: 'd2', name: 'Lighting' })
      mockCrmData({
        departments: [bedding, lighting],
        contacts: [
          fakeContact({ id: 'k1', name: 'Dana Reed', department: bedding }),
          fakeContact({ id: 'k2', name: 'Lee Park', department: lighting }),
        ],
      })
      renderPage(<ContactList />)
      await advance(0)
      expect(names()).toBe('Bedding;Lighting;')
    })

    it('departments renamed by someone else show there without downloading it', async () => {
      change('department', { id: 'd1', name: 'Bath' })
      change('department', { id: 'd2', name: 'Lamps' })
      change('department', { id: 'd1', name: 'Bed and Bath' })
      await advance(5_000)
      expect(names()).toBe('Bed and Bath;Lamps;')
      expect(api.fetchAllContacts).toHaveBeenCalledTimes(1)
      expect(departmentLoads()).toBe(2)
    })

    it('a change that carries no name leaves it as it is', async () => {
      change('department')
      await advance(5_000)
      expect(names()).toBe('Bedding;Lighting;')
      expect(api.fetchAllContacts).toHaveBeenCalledTimes(1)
    })

    /** What the database now holds for contact k1. */
    const nowIn = (name: string) =>
      vi.mocked(api.fetchContactChanges).mockResolvedValue({
        found: [{ segment: 'department', contact: fakeContact({ id: 'k1', name: 'Dana Reed', department: fakeDepartment({ id: 'd9', name }) }) }],
        archivedIds: [],
      })

    it('one contact save, announced by two tables, reads that contact once', async () => {
      nowIn('Garden')
      change('contact', { id: 'k1' })
      await advance(300)
      change('contact_company', { id: 'link', contact_id: 'k1' })
      await advance(5_000)
      expect(names()).toBe('Garden;Lighting;')
      expect(vi.mocked(api.fetchContactChanges).mock.calls).toEqual([[['k1']]])
      expect(api.fetchAllContacts).toHaveBeenCalledTimes(1)
      expect(departmentLoads()).toBe(1)
    })

    it('a contact deleted by someone else goes, without downloading the list', async () => {
      vi.mocked(api.fetchContactChanges).mockResolvedValue({ found: [], archivedIds: [] })
      change('contact', { id: 'k1' }, 'DELETE')
      await advance(5_000)
      expect(names()).toBe('Lighting;')
      expect(api.fetchAllContacts).toHaveBeenCalledTimes(1)
    })

    it("a link of one contact deleted with a change of another loads the list in full", async () => {
      change('contact', { id: 'k2' })
      change('contact_company', { id: 'link-of-k1' }, 'DELETE')
      await advance(5_000)
      expect(api.fetchContactChanges).not.toHaveBeenCalled()
      expect(api.fetchAllContacts).toHaveBeenCalledTimes(2)
    })

    it('contact changes missed during an outage load the list in full on reconnecting', async () => {
      connection('SUBSCRIBED')
      connection('CHANNEL_ERROR', new Error('socket closed'))
      connection('SUBSCRIBED')
      await advance(5_000)
      expect(api.fetchAllContacts).toHaveBeenCalledTimes(2)
    })
  })

  it('signing out cancels pending refreshes', async () => {
    const { rerender } = renderPage(<Shell signedIn />)
    await advance(0)

    change('note')
    rerender(<Shell signedIn={false} />)
    await advance(5_000)

    expect(noteLoads()).toBe(1)
    expect(live.removeChannel).toHaveBeenCalledWith(live.channel)
  })

  it('leaving the app cancels pending refreshes', async () => {
    const { unmount, queryClient } = renderPage(<Shell signedIn />)
    await advance(0)
    const refresh = vi.spyOn(queryClient, 'invalidateQueries')

    change('note')
    unmount()
    await advance(5_000)

    expect(refresh).not.toHaveBeenCalled()
    expect(live.removeChannel).toHaveBeenCalledWith(live.channel)
  })

  it('an outage gives one report and one refresh', async () => {
    renderPage(<Shell signedIn />)
    connection('SUBSCRIBED')
    await advance(0)
    expect(noteLoads()).toBe(1)

    const lost = new Error('socket closed')
    connection('CHANNEL_ERROR', lost)
    connection('TIMED_OUT')
    connection('CHANNEL_ERROR', new Error('still closed'))
    await advance(5_000)
    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith('realtime', lost)
    expect(noteLoads()).toBe(1)

    connection('SUBSCRIBED')
    connection('SUBSCRIBED')
    await advance(5_000)
    expect(noteLoads()).toBe(2)
    expect(departmentLoads()).toBe(2)

    // A later outage is a new one.
    connection('TIMED_OUT')
    connection('SUBSCRIBED')
    await advance(5_000)
    expect(reportError).toHaveBeenCalledTimes(2)
    expect(noteLoads()).toBe(3)
  })

  it('a connection closed by the service is opened again with a fresh sign-in', async () => {
    const { unmount } = renderPage(<Shell signedIn />)
    connection('SUBSCRIBED')
    await advance(0)

    live.listeners.length = 0
    connection('CLOSED')
    await advance(29_000)
    expect(live.channel.subscribe).toHaveBeenCalledTimes(1)
    await advance(1_000)
    expect(live.setAuth).toHaveBeenCalledTimes(1)
    expect(live.channel.subscribe).toHaveBeenCalledTimes(2)
    expect(live.setAuth.mock.invocationCallOrder[0]).toBeLessThan(itemAt(live.channel.subscribe.mock.invocationCallOrder, 1))

    // Changes made meanwhile were missed, so open lists reload; then live changes work again.
    connection('SUBSCRIBED')
    await advance(5_000)
    expect(noteLoads()).toBe(2)
    change('note')
    await advance(5_000)
    expect(noteLoads()).toBe(3)
    expect(reportError).not.toHaveBeenCalled()

    // Leaving while it waits opens nothing.
    connection('CLOSED')
    unmount()
    await advance(60_000)
    expect(live.channel.subscribe).toHaveBeenCalledTimes(2)
    expect(live.removeChannel).not.toHaveBeenCalled()
  })

  it('a normal connection and signing out report nothing', async () => {
    const { rerender } = renderPage(<Shell signedIn />)
    connection('SUBSCRIBED')
    await advance(5_000)
    rerender(<Shell signedIn={false} />)
    connection('CLOSED')
    connection('CHANNEL_ERROR')
    connection('SUBSCRIBED')
    await advance(5_000)

    expect(reportError).not.toHaveBeenCalled()
    expect(noteLoads()).toBe(1)
  })
})
