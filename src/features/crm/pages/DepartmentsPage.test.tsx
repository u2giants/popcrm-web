/**
 * @vitest-environment happy-dom
 *
 * Issue #114: what staff do on the Departments screen.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import * as api from '@/features/crm/api'
import type { CrmDepartment } from '@/lib/types'
import { fakeContact, fakeCustomer, fakeDepartment, findRow, mockCrmData, renderPage } from '@/test/renderPage'
import { DepartmentsPage } from './DepartmentsPage'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/crm/api')

const harbor = fakeCustomer({ id: 'c1', name: 'Harbor Goods' })
const northwind = fakeCustomer({ id: 'c2', name: 'Northwind Shops' })
const dana = fakeContact({ id: 'k1', name: 'Dana Reed', retailer: harbor })
const ana = fakeContact({ id: 'k2', name: 'Ana Cole', retailer: harbor })
const lee = fakeContact({ id: 'k3', name: 'Lee Park', retailer: northwind })
const sam = fakeContact({ id: 'k4', name: 'Sam Fox' })
const bedding = fakeDepartment({ id: 'd1', name: 'Bedding', retailer: harbor, primary_buyer: dana })

function mockDepartments() {
  mockCrmData({ customers: [harbor, northwind], departments: [bedding], contacts: [dana, ana, lee, sam] })
}

/** The file box is hidden behind the Import CSV button, so it has no role to find it by. */
async function importFile(container: HTMLElement, text: string) {
  await findRow('Bedding')
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Import CSV' }).disabled).toBe(false),
  )
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
  fireEvent.change(input, { target: { files: [new File([text], 'departments.csv', { type: 'text/csv' })] } })
}

describe('DepartmentsPage', () => {
  it("the primary contact list only offers that customer's contacts", async () => {
    mockDepartments()
    renderPage(<DepartmentsPage />)
    const row = await findRow('Bedding')

    fireEvent.click(within(row).getByText('Dana Reed'))

    expect(await screen.findByRole('button', { name: 'Ana Cole' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Dana Reed' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Lee Park' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Sam Fox' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Ana Cole' }))
    await waitFor(() => expect(api.updateDepartment).toHaveBeenCalledWith('d1', { primary_buyer: 'k2' }))
  })

  it('a file import reports how many failed', async () => {
    mockDepartments()
    vi.mocked(api.createDepartment).mockImplementation(async (values) => {
      if (values.name === 'Lamps') throw new Error('refused')
      return { ...fakeDepartment({ id: `new-${values.name}`, name: values.name! }), ...values } as CrmDepartment
    })
    const { container } = renderPage(<DepartmentsPage />)

    await importFile(container, 'Harbor Goods,Northwind Shops\nBedding,Lamps\nRugs,Clocks\n')

    expect(await screen.findByText('Added 2 of 3 departments (1 already existed)')).toBeTruthy()
    expect(screen.getByText(/1 of 3 departments failed/)).toBeTruthy()
    // One refusal does not stop the others.
    expect(vi.mocked(api.createDepartment).mock.calls.map(([values]) => values.name).sort()).toEqual([
      'Clocks',
      'Lamps',
      'Rugs',
    ])
  })

  it('a file import names a customer it could not find', async () => {
    mockDepartments()
    vi.mocked(api.createDepartment).mockImplementation(async (values) =>
      fakeDepartment({ id: 'new', name: values.name! }),
    )
    const { container } = renderPage(<DepartmentsPage />)

    await importFile(container, 'Harbor Goods,Mystery Mart\nRugs,Toys\n')

    expect(await screen.findByText('Added 1 departments (0 already existed)')).toBeTruthy()
    expect(screen.getByText(/not found or matched more than one: Mystery Mart/)).toBeTruthy()
    expect(api.createDepartment).toHaveBeenCalledTimes(1)
  })
})
