/**
 * @vitest-environment happy-dom
 *
 * Issue #114: what staff do on the Departments screen.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import * as api from '@/features/crm/api'
import { AFFECTED_BY } from '@/features/crm/cacheMap'
import type { CrmDepartment } from '@/lib/types'
import { fakeContact, fakeCustomer, fakeDepartment, findRow, mockCrmData, renderPage } from '@/test/renderPage'
import { DepartmentsPage } from './DepartmentsPage'

vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: { roles: ['administrator'] } }) }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/crm/api')

const harbor = fakeCustomer({ id: 'c1', name: 'Harbor Goods' })
const northwind = fakeCustomer({ id: 'c2', name: 'Northwind Shops' })
const dana = fakeContact({ id: 'k1', name: 'Dana Reed', customer: harbor })
const ana = fakeContact({ id: 'k2', name: 'Ana Cole', customer: harbor })
const lee = fakeContact({ id: 'k3', name: 'Lee Park', customer: northwind })
const sam = fakeContact({ id: 'k4', name: 'Sam Fox' })
const bedding = fakeDepartment({ id: 'd1', name: 'Bedding', customer: harbor, primary_contact: dana })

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
    await waitFor(() => expect(api.updateDepartment).toHaveBeenCalledWith('d1', { primary_contact: 'k2' }))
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

  // Issue #116: the name cell opened a rename box, and nothing else opened the panel.
  it('clicking a department name opens its panel', async () => {
    mockDepartments()
    renderPage(<DepartmentsPage />)
    const row = await findRow('Bedding')

    fireEvent.click(within(row).getByText('Bedding'))

    const panel = await screen.findByRole('dialog', { name: 'Bedding' })
    expect(within(panel).getByRole('button', { name: /Rename/ })).toBeTruthy()
    expect(api.updateDepartment).not.toHaveBeenCalled()
  })

  describe('a large file import', () => {
    const names = Array.from({ length: 40 }, (_, i) => `Aisle ${i + 1}`)
    const file = ['Harbor Goods', ...names].join('\n')

    it('imports no more than six departments at once', async () => {
      mockDepartments()
      let running = 0
      let most = 0
      vi.mocked(api.createDepartment).mockImplementation(async (values) => {
        most = Math.max(most, ++running)
        await new Promise((resolve) => setTimeout(resolve, 1))
        running--
        return fakeDepartment({ id: `new-${values.name}`, name: values.name! })
      })
      const { container } = renderPage(<DepartmentsPage />)

      await importFile(container, file)

      expect(await screen.findByText('Added 40 departments (0 already existed)', {}, { timeout: 4_000 })).toBeTruthy()
      expect(api.createDepartment).toHaveBeenCalledTimes(40)
      expect(most).toBe(6)
    })

    it('refreshes each list once (issue #119)', async () => {
      mockDepartments()
      vi.mocked(api.createDepartment).mockImplementation(async (values) =>
        fakeDepartment({ id: `new-${values.name}`, name: values.name! }),
      )
      const { container, queryClient } = renderPage(<DepartmentsPage />)
      const refresh = vi.spyOn(queryClient, 'invalidateQueries')

      await importFile(container, file)

      expect(await screen.findByText('Added 40 departments (0 already existed)', {}, { timeout: 4_000 })).toBeTruthy()
      expect(refresh).toHaveBeenCalledTimes(AFFECTED_BY.department.length)
    })

    it('reports how many departments failed', async () => {
      mockDepartments()
      vi.mocked(api.createDepartment).mockImplementation(async (values) => {
        if (/[05]$/.test(values.name!)) throw new Error('refused')
        return fakeDepartment({ id: `new-${values.name}`, name: values.name! })
      })
      const { container } = renderPage(<DepartmentsPage />)

      await importFile(container, file)

      expect(await screen.findByText('Added 32 of 40 departments (0 already existed)')).toBeTruthy()
      expect(screen.getByText('8 of 40 departments failed; only the saved ones appear below.')).toBeTruthy()
      expect(api.createDepartment).toHaveBeenCalledTimes(40)
    })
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
