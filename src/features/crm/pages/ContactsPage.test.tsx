/**
 * @vitest-environment happy-dom
 *
 * Issue #114: what staff do on the Contacts screen.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import * as api from '@/features/crm/api'
import { refreshAfter } from '@/features/crm/cacheMap'
import type { CrmContact } from '@/features/crm/contact'
import { idOf } from '@/features/crm/format'
import {
  fakeContact,
  fakeCustomer,
  fakeDepartment,
  findRow,
  mockCrmData,
  renderPage,
} from '@/test/renderPage'
import { ContactsPage } from './ContactsPage'
import { itemAt } from '@/test/itemAt'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/crm/api')
// The contact panel shows some actions to administrators only.
vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: { roles: ['administrator'] } }) }))

const harbor = fakeCustomer({ id: 'c1', name: 'Harbor Goods' })
const northwind = fakeCustomer({ id: 'c2', name: 'Northwind Shops' })
const bedding = fakeDepartment({ id: 'd1', name: 'Bedding', retailer: harbor })
const lighting = fakeDepartment({ id: 'd2', name: 'Lighting', retailer: northwind })

const dana = fakeContact({ id: 'k1', name: 'Dana Reed', job_title: 'BUYER', retailer: harbor, department: bedding })
const lee = fakeContact({ id: 'k2', name: 'Lee Park', retailer: northwind })
const sam = fakeContact({ id: 'k3', name: 'Sam Fox' })

function mockContacts() {
  mockCrmData({
    customers: [harbor, northwind],
    departments: [bedding, lighting],
    contacts: [dana, lee, sam],
  })
}

function mockPaginatedContacts() {
  const contacts = Array.from({ length: 60 }, (_, i) => {
    const name = i < 55
      ? `Alpha ${String(i + 1).padStart(2, '0')}`
      : `Beta ${String(i - 54).padStart(2, '0')}`
    return fakeContact({ id: `paging-${i}`, name, retailer: harbor })
  })
  mockCrmData({ customers: [harbor], contacts })
  return contacts
}

// Radix tabs activate on mousedown, not click.
const openTab = (name: RegExp) => fireEvent.mouseDown(screen.getByRole('tab', { name }))

/** Click the cell showing `from`, then pick `to` from the list it opens. */
function editCell(row: HTMLElement, from: string, to: string) {
  fireEvent.click(within(row).getByText(from))
  fireEvent.click(screen.getByRole('button', { name: to }))
}

/** From here on a list refresh never answers, so only the screen's own undo can restore a value. */
function holdRefreshes() {
  const never = () => new Promise<never>(() => {})
  vi.mocked(api.fetchContactSegment).mockImplementation(never)
  vi.mocked(api.fetchAllContacts).mockImplementation(never)
}

describe('ContactsPage', () => {
  it('searching from page 2 shows page 1', async () => {
    mockPaginatedContacts()
    renderPage(<ContactsPage />)
    expect(await screen.findByText('1 / 2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText('2 / 2')).toBeTruthy()

    fireEvent.change(screen.getByPlaceholderText('Search name, email, title…'), { target: { value: 'Alpha' } })
    expect(screen.getByText('1 / 2')).toBeTruthy()
  })

  it('a background refresh adding a contact keeps page 2', async () => {
    const contacts = mockPaginatedContacts()
    const { queryClient } = renderPage(<ContactsPage />)
    expect(await screen.findByText('1 / 2')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByText('2 / 2')).toBeTruthy()

    const added = fakeContact({ id: 'paging-60', name: 'Beta 06', retailer: harbor })
    vi.mocked(api.fetchContactSegment).mockResolvedValue([...contacts, added])
    refreshAfter(queryClient, 'contact')

    expect(await findRow('Beta 06')).toBeTruthy()
    expect(screen.getByText('2 / 2')).toBeTruthy()
  })

  // Why the refresh map lists only defunctContacts for this change (#103).
  it('a defunct mark shows without loading contacts again', async () => {
    mockContacts()
    const { queryClient } = renderPage(<ContactsPage />)
    const row = await findRow('Dana Reed')
    expect(within(row).queryByText('Defunct')).toBeNull()

    vi.mocked(api.fetchDefunctContacts).mockResolvedValue({ k1: 'quit' })
    refreshAfter(queryClient, 'defunctContact')
    expect(await within(row).findByText('Defunct')).toBeTruthy()
    expect(api.fetchContactSegment).toHaveBeenCalledTimes(1)
    expect(api.fetchContactSegmentCounts).toHaveBeenCalledTimes(1)
  })

  it('each tab loads its own list', async () => {
    mockContacts()
    const inDepartment = fakeContact({ id: 'k4', name: 'Only In Departments', retailer: harbor, department: bedding })
    const everyone = fakeContact({ id: 'k5', name: 'Only In All' })
    vi.mocked(api.fetchContactSegment).mockImplementation(
      async (segment) => ({ customer: [dana], department: [inDepartment], triage: [sam] })[segment],
    )
    vi.mocked(api.fetchAllContacts).mockResolvedValue([everyone])
    renderPage(<ContactsPage />)

    expect(await findRow('Dana Reed')).toBeTruthy()
    // A tab nobody opened is not downloaded.
    expect(vi.mocked(api.fetchContactSegment).mock.calls.map(([segment]) => segment)).toEqual(['customer'])
    expect(api.fetchAllContacts).not.toHaveBeenCalled()

    openTab(/Dept\. Contacts/)
    expect(await findRow('Only In Departments')).toBeTruthy()
    expect(screen.queryByText('Dana Reed')).toBeNull()

    openTab(/Triage/)
    expect(await findRow('Sam Fox')).toBeTruthy()
    expect(screen.queryByText('Only In Departments')).toBeNull()

    openTab(/All/)
    expect(await findRow('Only In All')).toBeTruthy()
    expect(screen.queryByText('Sam Fox')).toBeNull()
  })

  it('changing the customer clears a department that no longer belongs', async () => {
    mockContacts()
    renderPage(<ContactsPage />)
    const row = await findRow('Dana Reed')
    holdRefreshes()

    editCell(row, 'Harbor Goods', 'Northwind Shops')

    await waitFor(() =>
      expect(api.updateContact).toHaveBeenCalledWith('k1', { retailer: 'c2', department: null }),
    )
    expect(within(row).getByText('Northwind Shops')).toBeTruthy()
    expect(within(row).queryByText('Bedding')).toBeNull()
  })

  // The database stores a contact's department per customer (docs/quirks.md).
  it("changing the department sends the contact's current customer with it", async () => {
    mockContacts()
    renderPage(<ContactsPage />)
    const row = await findRow('Dana Reed')

    editCell(row, 'Bedding', 'Unassigned')

    await waitFor(() => expect(api.updateContact).toHaveBeenCalledWith('k1', { department: null, retailer: harbor }))
  })

  it('the contact panel follows the same customer and department rule', async () => {
    mockContacts()
    renderPage(<ContactsPage />)
    const row = await findRow('Dana Reed')
    holdRefreshes()

    fireEvent.click(within(row).getByText('Dana Reed'))
    const panel = await screen.findByRole('dialog', { name: 'Dana Reed' })
    fireEvent.click(within(panel).getByRole('button', { name: 'Edit' }))
    fireEvent.click(within(panel).getByRole('button', { name: 'Harbor Goods' }))
    fireEvent.click(screen.getByRole('button', { name: 'Northwind Shops' }))
    fireEvent.click(within(panel).getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('Contact saved')).toBeTruthy()
    expect(idOf(itemAt(vi.mocked(api.updateContact).mock.calls, 0)[1].retailer)).toBe('c2')
    expect(itemAt(vi.mocked(api.updateContact).mock.calls, 0)[1].department).toBeNull()
    expect(within(panel).getByText('Northwind Shops')).toBeTruthy()
    expect(within(panel).getByText('Select department')).toBeTruthy()
  })

  describe('a failed edit puts the old value back', () => {
    it('for a title', async () => {
      mockContacts()
      let failSave: (error: Error) => void = () => {}
      vi.mocked(api.updateContact).mockImplementation(() => new Promise((_, reject) => { failSave = reject }))
      renderPage(<ContactsPage />)
      const row = await findRow('Dana Reed')
      holdRefreshes()

      editCell(row, 'BUYER', 'DMM')

      // The new value shows while the save is still running.
      expect(await within(row).findByText('DMM')).toBeTruthy()
      await waitFor(() => expect(api.updateContact).toHaveBeenCalledWith('k1', { job_title: 'DMM' }))
      failSave(new Error('connection lost'))
      expect(await screen.findByText('Could not save change')).toBeTruthy()
      expect(within(row).getByText('BUYER')).toBeTruthy()
      expect(within(row).queryByText('DMM')).toBeNull()
    })

    it('for a customer, together with the department it cleared', async () => {
      mockContacts()
      vi.mocked(api.updateContact).mockRejectedValue(new Error('connection lost'))
      renderPage(<ContactsPage />)
      const row = await findRow('Dana Reed')
      holdRefreshes()

      editCell(row, 'Harbor Goods', 'Northwind Shops')

      expect(await screen.findByText('Could not save change')).toBeTruthy()
      expect(within(row).getByText('Harbor Goods')).toBeTruthy()
      expect(within(row).getByText('Bedding')).toBeTruthy()
    })

    it('for a department, together with the customer it filled in', async () => {
      mockContacts()
      vi.mocked(api.updateContact).mockRejectedValue(new Error('connection lost'))
      renderPage(<ContactsPage />)
      await findRow('Dana Reed')
      openTab(/Triage/)
      const row = await findRow('Sam Fox')
      holdRefreshes()

      const departmentCell = within(row).getAllByRole('cell').at(-1)!
      fireEvent.click(departmentCell)
      fireEvent.click(screen.getByRole('button', { name: 'Bedding' }))

      expect(await screen.findByText('Could not save change')).toBeTruthy()
      expect(within(row).queryByText('Bedding')).toBeNull()
      expect(within(row).queryByText('Harbor Goods')).toBeNull()
    })
  })

  // Issue #113: the page knows the All list from the start, but loads it only when its tab opens.
  it('editing on one tab does not empty another tab', async () => {
    mockContacts()
    renderPage(<ContactsPage />)
    const row = await findRow('Dana Reed')
    let finishLoading: (contacts: CrmContact[]) => void = () => {}
    vi.mocked(api.fetchAllContacts).mockImplementation(() => new Promise((resolve) => { finishLoading = resolve }))

    editCell(row, 'BUYER', 'DMM')
    await waitFor(() => expect(api.updateContact).toHaveBeenCalledWith('k1', { job_title: 'DMM' }))

    openTab(/All/)
    await waitFor(() => expect(api.fetchAllContacts).toHaveBeenCalled())
    expect(screen.queryByText('No contacts match')).toBeNull()

    finishLoading([dana, lee, sam])
    expect(await findRow('Sam Fox')).toBeTruthy()
  })

  it('Hide defunct removes only defunct contacts', async () => {
    mockContacts()
    vi.mocked(api.fetchDefunctContacts).mockResolvedValue({ k2: 'quit' })
    renderPage(<ContactsPage />)
    const row = await findRow('Lee Park')
    expect(await within(row).findByText('Defunct')).toBeTruthy()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Hide defunct' }))
    expect(screen.queryByText('Lee Park')).toBeNull()
    expect(screen.getByText('Dana Reed')).toBeTruthy()

    fireEvent.click(screen.getByRole('checkbox', { name: 'Hide defunct' }))
    expect(screen.getByText('Lee Park')).toBeTruthy()
  })
})
