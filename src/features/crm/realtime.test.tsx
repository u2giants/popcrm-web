/**
 * @vitest-environment happy-dom
 *
 * Issue #114: live refresh groups quick changes and stops when staff leave.
 * Issue #103: which lists a live change refreshes comes from cacheMap.ts.
 * Issue #138: lost live updates are reported once, and lists catch up afterwards.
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
import { useCrmRealtimeInvalidation } from './realtime'

type Listener = { filter: { schema: string; table: string }; notify: (change: { new: object }) => void }

const live = vi.hoisted(() => ({
  listeners: [] as Listener[],
  channel: { on: vi.fn(), subscribe: vi.fn() },
  removeChannel: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  supabase: { channel: () => live.channel, removeChannel: live.removeChannel },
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
function change(table: string, row: object = {}) {
  const matches = live.listeners.filter((l) => l.filter.table === table)
  expect(matches).toHaveLength(1)
  matches[0].notify({ new: row })
}

/** Report the state of the live connection, as the Supabase client would. */
function connection(status: string, error?: Error) {
  const report = live.channel.subscribe.mock.calls[0][0] as (status: string, error?: Error) => void
  report(status, error)
}

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const noteLoads = () => vi.mocked(api.fetchNotes).mock.calls.length
const departmentLoads = () => vi.mocked(api.fetchDepartments).mock.calls.length

beforeEach(() => {
  vi.useFakeTimers()
  live.listeners.length = 0
  live.channel.on.mockImplementation((_event: string, filter: Listener['filter'], notify: Listener['notify']) => {
    live.listeners.push({ filter, notify })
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

    it('one contact save, announced by two tables, reloads the contact list once', async () => {
      change('contact', { id: 'k1' })
      await advance(300)
      change('contact_company')
      await advance(5_000)
      expect(api.fetchAllContacts).toHaveBeenCalledTimes(2)
    })

    it('a contact changed by someone else reloads the contact list only', async () => {
      change('contact', { id: 'k1' })
      await advance(5_000)
      expect(api.fetchAllContacts).toHaveBeenCalledTimes(2)
      expect(departmentLoads()).toBe(1)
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
