/**
 * @vitest-environment happy-dom
 *
 * Issue #114: live refresh groups quick changes and stops when staff leave.
 * Issue #138: lost live updates are reported once, and lists catch up afterwards.
 */
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '@/features/crm/api'
import { reportError } from '@/lib/report'
import { mockCrmData, renderPage } from '@/test/renderPage'
import { useDepartmentsQuery, useNotesQuery } from './queries'
import { useCrmRealtimeInvalidation } from './realtime'

type Listener = { filter: { schema: string; table: string }; notify: () => void }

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
function change(table: string) {
  const matches = live.listeners.filter((l) => l.filter.table === table)
  expect(matches).toHaveLength(1)
  matches[0].notify()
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
  live.channel.on.mockImplementation((_event: string, filter: Listener['filter'], notify: () => void) => {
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

  it('changes to two lists refresh both', async () => {
    renderPage(<Shell signedIn />)
    await advance(0)

    change('note')
    change('department')
    await advance(5_000)

    expect(noteLoads()).toBe(2)
    expect(departmentLoads()).toBe(2)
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
