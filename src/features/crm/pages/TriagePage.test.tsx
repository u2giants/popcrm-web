/**
 * @vitest-environment happy-dom
 *
 * Issue #114: what staff do on the Quick Triage screen.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import * as api from '@/features/crm/api'
import { fakeContact, fakeCustomer, fakeDepartment, mockCrmData, renderPage } from '@/test/renderPage'
import { TriagePage } from './TriagePage'

vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: { roles: ['administrator'] } }) }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/crm/api')

const harbor = fakeCustomer({ id: 'c1', name: 'Harbor Goods' })
const northwind = fakeCustomer({ id: 'c2', name: 'Northwind Shops' })
const departments = [
  fakeDepartment({ id: 'd1', name: 'Bedding', retailer: harbor }),
  fakeDepartment({ id: 'd2', name: 'Bedding', retailer: northwind }),
]
const ana = fakeContact({ id: 'k1', name: 'Ana Cole', retailer: harbor })
const dana = fakeContact({ id: 'k2', name: 'Dana Reed', retailer: harbor })

const currentContact = (name: string) => screen.findByRole('heading', { name })

describe('TriagePage', () => {
  it('assigning a department moves to the next contact', async () => {
    mockCrmData({ customers: [harbor, northwind], departments, contacts: [dana, ana] })
    renderPage(<TriagePage />)
    await currentContact('Ana Cole')
    expect(screen.getByText('1 of 2')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Choose department' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Bedding' }))
    fireEvent.click(screen.getByRole('button', { name: 'Assign department' }))

    expect(await currentContact('Dana Reed')).toBeTruthy()
    expect(api.updateContact).toHaveBeenCalledWith('k1', { retailer: 'c1', department: 'd1' })
    expect(screen.getByText('1 of 1')).toBeTruthy()
    expect(screen.getByText('Contact routed to department')).toBeTruthy()
  })

  it('a failed assignment stays on the same contact', async () => {
    mockCrmData({ customers: [harbor, northwind], departments, contacts: [dana, ana] })
    vi.mocked(api.updateContact).mockRejectedValue(new Error('connection lost'))
    renderPage(<TriagePage />)
    await currentContact('Ana Cole')

    fireEvent.click(screen.getByRole('button', { name: 'Choose department' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Bedding' }))
    fireEvent.click(screen.getByRole('button', { name: 'Assign department' }))

    expect(await screen.findByText('Could not route contact')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Ana Cole' })).toBeTruthy()
    expect(screen.getByText('1 of 2')).toBeTruthy()
  })

  it('an existing department name is reused', async () => {
    mockCrmData({ customers: [harbor, northwind], departments, contacts: [dana, ana] })
    renderPage(<TriagePage />)
    await currentContact('Ana Cole')

    fireEvent.change(screen.getByRole('textbox', { name: 'Create department in this company' }), {
      target: { value: ' bedding ' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create department' }))

    // This customer's Bedding, not the other customer's department of the same name.
    await waitFor(() =>
      expect(api.updateContact).toHaveBeenCalledWith('k1', { retailer: 'c1', department: 'd1' }),
    )
    expect(api.createDepartment).not.toHaveBeenCalled()
    expect(await currentContact('Dana Reed')).toBeTruthy()
  })

  it('a contact with no name does not crash the page', async () => {
    // The type says every contact has a name, but the live data can hold none.
    const nameless = fakeContact({
      id: 'k3',
      name: null as unknown as string,
      email: 'front.desk@harbor.example',
      retailer: harbor,
    })
    mockCrmData({ customers: [harbor], departments, contacts: [dana, nameless, ana] })
    renderPage(<TriagePage />)

    expect(await screen.findByText('front.desk@harbor.example')).toBeTruthy()
    expect(screen.getByText('1 of 3')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(await currentContact('Ana Cole')).toBeTruthy()
  })
})
