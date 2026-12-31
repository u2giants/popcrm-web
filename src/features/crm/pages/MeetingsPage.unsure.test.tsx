/**
 * @vitest-environment happy-dom
 *
 * Issue #178: a person sees the meetings the filter was unsure of, and says
 * keep or leave out.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '@/features/crm/api'
import { mockCrmData, renderPage } from '@/test/renderPage'
import { MeetingsPage } from './MeetingsPage'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/crm/api')
let roles: string[] = []
vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: { roles } }) }))

const reason = 'Not clear what it is about'
const line = { id: 'ff-1', title: 'Line review', date: '2026-12-30T15:00:00Z', participants: 'Buyer One <buyer@shop.example>', reason }
const unknown = { id: 'ff-2', title: null, date: null, participants: '', reason }

beforeEach(() => {
  roles = ['sales']
  mockCrmData({})
  vi.mocked(api.fetchMeetingNotes).mockResolvedValue([])
  vi.mocked(api.fetchUnsureMeetings).mockResolvedValue({ total: 2, meetings: [line, unknown] })
})

async function openTab() {
  renderPage(<MeetingsPage />)
  const tab = await screen.findByRole('tab', { name: /Unsure\s*2/ })
  fireEvent.mouseDown(tab)
  await screen.findByText('Line review')
}

describe('unsure meetings', () => {
  it('lists title, participants and reason, also when the title is unknown', async () => {
    await openTab()
    expect(screen.getByText('Buyer One <buyer@shop.example>')).toBeTruthy()
    expect(screen.getByText('Title could not be loaded')).toBeTruthy()
    expect(screen.getAllByText(reason).length).toBeGreaterThanOrEqual(2)
  })

  it('keep saves at once and refreshes the list', async () => {
    await openTab()
    fireEvent.click(screen.getByRole('button', { name: 'Keep Line review' }))
    await waitFor(() => expect(api.decideMeeting).toHaveBeenCalledWith('ff-1', 'keep'))
    await waitFor(() => expect(api.fetchUnsureMeetings).toHaveBeenCalledTimes(2))
  })

  it('leave out asks first', async () => {
    await openTab()
    fireEvent.click(screen.getByRole('button', { name: 'Leave out Line review' }))
    expect(api.decideMeeting).not.toHaveBeenCalled()
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Leave out' }))
    await waitFor(() => expect(api.decideMeeting).toHaveBeenCalledWith('ff-1', 'leave_out'))
  })

  it('says so when the answer could not be saved', async () => {
    vi.mocked(api.decideMeeting).mockRejectedValue(new Error('offline'))
    await openTab()
    fireEvent.click(screen.getByRole('button', { name: 'Keep Line review' }))
    expect(await screen.findByText('Could not save your answer')).toBeTruthy()
  })

  it('shows no buttons to staff who may not change meetings', async () => {
    roles = ['designer']
    await openTab()
    expect(screen.queryByRole('button', { name: /^(Keep|Leave out) / })).toBeNull()
  })
})
