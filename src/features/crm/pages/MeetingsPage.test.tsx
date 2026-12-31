import type { CrmContact } from '@/features/crm/contact'
/**
 * @vitest-environment happy-dom
 *
 * Issue #56 step 1: a meeting's department must belong to its customer. The
 * department edit list is scoped per row to that customer's departments, and
 * changing the customer clears a department that no longer belongs to it
 * (optimistically, with rollback on failure) — the ContactsPage pattern.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import type { CrmDepartment, CrmMeetingNote, Retailer } from '@/lib/types'
import { crmKeys } from '@/features/crm/queries'
import { itemAt } from '@/test/itemAt'

const toasts = { error: vi.fn(), success: vi.fn() }
vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
// The drawer is not under test here; nulling it keeps the mock surface small.
vi.mock('@/features/crm/components/MeetingDrawer', () => ({ MeetingDrawer: () => null }))

const acme: Retailer = {
  id: 'c1',
  name: 'Acme',
  display_name: null,
  status: 'active',
  domain: null,
  logo_url: null,
  customer_status: 'ACTIVE_CUSTOMER',
  chain_type: null,
  routing_aliases: null,
}
const globex: Retailer = { ...acme, id: 'c2', name: 'Globex' }

const departments: CrmDepartment[] = [
  { id: 'd1', name: 'Buying', category: null, division: null, active: true, retailer: acme, primary_buyer: null },
  { id: 'd2', name: 'Media', category: null, division: null, active: true, retailer: globex, primary_buyer: null },
]

const meetings: CrmMeetingNote[] = [
  {
    id: 'm1',
    name: 'Line review',
    date: '2026-11-01',
    participants: null,
    summary: null,
    action_items: null,
    source: null,
    fireflies_transcript_id: null,
    retailer: acme,
    department: itemAt(departments, 0),
    contact: null,
  },
]

const buyers: CrmContact[] = []
let contactsQuery: { data?: CrmContact[]; isPending: boolean; isError?: boolean } = { data: buyers, isPending: false }

// Only the save call is faked, so the real hook shows and undoes the edit (#113).
const mutateAsync = vi.fn<(edit: { id: string; values: Partial<CrmMeetingNote> }) => Promise<void>>()
vi.mock('@/features/crm/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/crm/api')>()),
  updateMeetingNote: (id: string, values: Partial<CrmMeetingNote>) => mutateAsync({ id, values }),
}))

vi.mock('@/features/crm/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/crm/queries')>()
  return {
    ...actual,
    listData: (data: unknown) => data ?? [],
    useMeetingsQuery: vi.fn(() => ({ data: meetings, isPending: false, isError: false, refetch: vi.fn() })),
    useCustomerPickerQuery: vi.fn(() => ({ data: [acme, globex], isPending: false })),
    useDepartmentsQuery: vi.fn(() => ({ data: departments, isPending: false })),
    useAllContactsQuery: vi.fn(() => contactsQuery),
    useCustomerDisplayName: vi.fn(() => (value: unknown) =>
      value && typeof value === 'object' ? ((value as { name?: string }).name ?? '') : ''),
  }
})

const { MeetingsPage } = await import('./MeetingsPage')

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  queryClient.setQueryData(crmKeys.meetings(-1), meetings)
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <MeetingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return queryClient
}

function openCellEditor(rowText: string) {
  fireEvent.click(screen.getByText(rowText))
}

beforeEach(() => {
  vi.clearAllMocks()
  contactsQuery = { data: buyers, isPending: false }
  itemAt(meetings, 0).contact = null
})

afterEach(cleanup)

describe('Meetings department options are customer-scoped (issue #56)', () => {
  it('offers only the row customer\'s departments in the department edit list', () => {
    renderPage()
    openCellEditor('Line review') // any cell would do; the row must render
    openCellEditor('Buying') // the department cell of the Acme row
    // The dropdown offers Acme's department plus Unassigned — not Globex's.
    expect(screen.getByRole('button', { name: 'Unassigned' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Buying' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Media' })).toBeNull()
  })

  it('clears the department when the customer changes to one it does not belong to', async () => {
    const queryClient = renderPage()
    openCellEditor('Acme') // the customer cell of the row
    fireEvent.click(screen.getByRole('button', { name: 'Globex' }))
    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({ id: 'm1', values: { retailer: 'c2', department: null } }),
    )
    const row = queryClient.getQueryData<CrmMeetingNote[]>(crmKeys.meetings(-1))?.find((m) => m.id === 'm1')
    expect(row?.department).toBeNull()
    expect((row?.retailer as Retailer).id).toBe('c2')
  })

  it('restores the department when the customer change fails to save', async () => {
    mutateAsync.mockRejectedValueOnce(new Error('rpc offline'))
    const queryClient = renderPage()
    openCellEditor('Acme')
    fireEvent.click(screen.getByRole('button', { name: 'Globex' }))
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith('Could not save change', expect.anything()))
    const row = queryClient.getQueryData<CrmMeetingNote[]>(crmKeys.meetings(-1))?.find((m) => m.id === 'm1')
    expect((row?.retailer as Retailer).id).toBe('c1')
    expect((row?.department as CrmDepartment).id).toBe('d1')
  })
})

describe('Meetings fill in a missing customer (issue #116)', () => {
  const original = { ...meetings[0] }
  beforeEach(() => Object.assign(itemAt(meetings, 0), { retailer: null, department: null }))
  afterEach(() => Object.assign(itemAt(meetings, 0), original))

  it("choosing a department fills in the meeting's customer", async () => {
    const queryClient = renderPage()
    // Radix tabs activate on mousedown, not click.
    fireEvent.mouseDown(screen.getByRole('tab', { name: /Triage/ }))
    const row = screen.getByText('Line review').closest('tr')!
    const departmentColumn = screen.getAllByRole('columnheader').findIndex((h) => h.textContent?.includes('Department'))
    fireEvent.click(itemAt(row.querySelectorAll('td'), departmentColumn))
    fireEvent.click(screen.getByRole('button', { name: 'Media' }))

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({ id: 'm1', values: { department: 'd2', retailer: 'c2' } }),
    )
    const shown = queryClient.getQueryData<CrmMeetingNote[]>(crmKeys.meetings(-1))?.find((m) => m.id === 'm1')
    expect((shown?.retailer as Retailer).name).toBe('Globex')
    expect((shown?.department as CrmDepartment).name).toBe('Media')
  })
})

describe('Meetings never waits for the contact list (issue #120)', () => {
  const holly = { id: 'b1', name: 'Holly Price' } as CrmContact

  it('shows meetings while contacts are still loading', () => {
    contactsQuery = { data: undefined, isPending: true }
    itemAt(meetings, 0).contact = holly
    renderPage()
    expect(screen.getByText('Line review')).toBeTruthy()
    // The cell shows the linked person's name, never a raw id.
    openCellEditor('Holly Price')
    expect(screen.queryByText('b1')).toBeNull()
    // The picker says it is loading, offers no empty choice, and saves nothing.
    expect(screen.queryByRole('button', { name: 'Unassigned' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Loading contacts…' }))
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('says so when contacts could not be loaded, and saves nothing', () => {
    contactsQuery = { data: undefined, isPending: false, isError: true }
    itemAt(meetings, 0).contact = holly
    renderPage()
    openCellEditor('Holly Price')
    fireEvent.click(screen.getByRole('button', { name: 'Contacts could not be loaded' }))
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('offers every contact once they have arrived', async () => {
    contactsQuery = { data: [holly, { ...holly, id: 'b2', name: 'Cara Voss' }], isPending: false }
    itemAt(meetings, 0).contact = holly
    renderPage()
    openCellEditor('Holly Price')
    fireEvent.click(screen.getByRole('button', { name: 'Cara Voss' }))
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'm1', values: { contact: 'b2' } }))
  })
})
