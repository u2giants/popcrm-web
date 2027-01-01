/**
 * @vitest-environment happy-dom
 *
 * Issue #114: the department panel.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import * as api from '@/features/crm/api'
import {
  fakeContact,
  fakeCustomer,
  fakeDepartment,
  fakeProgram,
  mockCrmData,
  renderPage,
} from '@/test/renderPage'
import { DepartmentDrawer } from './DepartmentDrawer'

vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: { roles: ['administrator'] } }) }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/crm/api')

const harbor = fakeCustomer({ id: 'c1', name: 'Harbor Goods' })
const northwind = fakeCustomer({ id: 'c2', name: 'Northwind Shops' })
const bedding = fakeDepartment({ id: 'd1', name: 'Bedding', retailer: harbor })
const lighting = fakeDepartment({ id: 'd2', name: 'Lighting', retailer: harbor })
const dana = fakeContact({ id: 'k1', name: 'Dana Reed', retailer: harbor, department: bedding })
const ana = fakeContact({ id: 'k2', name: 'Ana Cole', retailer: harbor, department: lighting })
const lee = fakeContact({ id: 'k3', name: 'Lee Park', retailer: northwind })

function mockPanel() {
  mockCrmData({
    customers: [harbor, northwind],
    departments: [bedding, lighting],
    contacts: [dana, ana, lee],
    programs: [
      fakeProgram({ id: 'o1', name: 'Spring throws', department: bedding }),
      fakeProgram({ id: 'o2', name: 'Desk lamps', department: lighting }),
    ],
  })
}

const openPanel = () =>
  renderPage(<DepartmentDrawer row={bedding} departments={[bedding, lighting]} onClose={vi.fn()} />)

describe('DepartmentDrawer', () => {
  it("lists only this department's contacts and programs", async () => {
    mockPanel()
    openPanel()

    expect(await screen.findByText('Dana Reed')).toBeTruthy()
    expect(await screen.findByText('Spring throws')).toBeTruthy()
    expect(screen.queryByText('Ana Cole')).toBeNull()
    expect(screen.queryByText('Desk lamps')).toBeNull()
  })

  it("the primary contact list offers every contact of that customer and no one else's", async () => {
    mockPanel()
    openPanel()
    await screen.findByText('Dana Reed')

    fireEvent.click(screen.getByRole('button', { name: 'Select contact' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Ana Cole' }))

    await waitFor(() => expect(api.updateDepartment).toHaveBeenCalledWith('d1', { primary_contact: 'k2' }))
    expect(screen.queryByText('Lee Park')).toBeNull()
  })

  it('a failed contact load says so and does not count zero', async () => {
    mockPanel()
    vi.mocked(api.fetchContactsForDepartment).mockRejectedValue(new Error('connection lost'))
    openPanel()

    expect(await screen.findByText(/Could not load this department’s contacts/)).toBeTruthy()
    expect(screen.getByText('Contacts (—)')).toBeTruthy()
    expect(screen.queryByText('No contacts assigned to this department.')).toBeNull()
  })

  it('a failed program load says so and does not count zero', async () => {
    mockPanel()
    vi.mocked(api.fetchOpportunities).mockRejectedValue(new Error('connection lost'))
    openPanel()

    expect(await screen.findByText(/Could not load this department’s programs/)).toBeTruthy()
    expect(screen.getByText('Programs (—)')).toBeTruthy()
    expect(screen.queryByText('No programs assigned to this department.')).toBeNull()

    // Retry loads them.
    vi.mocked(api.fetchOpportunities).mockResolvedValue([
      fakeProgram({ id: 'o1', name: 'Spring throws', department: bedding }),
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Spring throws')).toBeTruthy()
    expect(screen.getByText('Programs (1)')).toBeTruthy()
  })

  it('a rename is saved, and a failed one keeps the window open', async () => {
    mockPanel()
    vi.mocked(api.updateDepartment).mockRejectedValueOnce(new Error('connection lost'))
    openPanel()

    fireEvent.click(await screen.findByRole('button', { name: 'Rename department' }))
    const dialog = await screen.findByRole('dialog', { name: 'Rename department' })
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'New department name' }), {
      target: { value: ' Soft home ' },
    })
    const save = within(dialog).getByRole('button', { name: 'Yes, rename department' })

    fireEvent.click(save)
    expect(await screen.findByText('Could not update department')).toBeTruthy()
    expect(screen.getByRole('dialog', { name: 'Rename department' })).toBeTruthy()

    fireEvent.click(save)
    expect(await screen.findByText('Department renamed to Soft home')).toBeTruthy()
    expect(api.updateDepartment).toHaveBeenLastCalledWith('d1', { name: 'Soft home' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename department' })).toBeNull())
  })
})
