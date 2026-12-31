/**
 * @vitest-environment happy-dom
 *
 * Issue #114: what staff do on the Programs list.
 */
import { fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { fakeCustomer, fakeProgram, findRow, mockCrmData, renderPage } from '@/test/renderPage'
import { ProgramsPage } from './ProgramsPage'

vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: { roles: ['administrator'] } }) }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/crm/api')

const harbor = fakeCustomer({ id: 'c1', name: 'Harbor Goods' })
const northwind = fakeCustomer({ id: 'c2', name: 'Northwind Shops' })
const programs = [
  fakeProgram({ id: 'o1', name: 'Spring throws', retailer: harbor }),
  fakeProgram({ id: 'o2', name: 'Spring clocks', retailer: northwind }),
  fakeProgram({ id: 'o3', name: 'Fall lamps', retailer: harbor, stage: null }),
]

describe('ProgramsPage', () => {
  it('filters combine: the page search and a column search', async () => {
    mockCrmData({ customers: [harbor, northwind], programs })
    renderPage(<ProgramsPage />)
    await findRow('Spring throws')

    fireEvent.change(screen.getByRole('textbox', { name: /Search name/ }), { target: { value: 'spring' } })
    expect(screen.queryByText('Fall lamps')).toBeNull()
    expect(screen.getByText('Spring clocks')).toBeTruthy()

    fireEvent.change(screen.getByRole('textbox', { name: 'Search Customer' }), { target: { value: 'harbor' } })
    expect(screen.getByText('Spring throws')).toBeTruthy()
    expect(screen.queryByText('Spring clocks')).toBeNull()
    expect(screen.queryByText('Fall lamps')).toBeNull()
  })

  it('a program with no stage is still listed', async () => {
    mockCrmData({ customers: [harbor, northwind], programs })
    renderPage(<ProgramsPage />)

    expect(await findRow('Fall lamps')).toBeTruthy()
  })

  it('clicking a program opens its window', async () => {
    mockCrmData({ customers: [harbor, northwind], programs })
    renderPage(<ProgramsPage />)
    const row = await findRow('Spring clocks')
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(within(row).getByRole('button', { name: 'Spring clocks' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getAllByRole('heading', { name: 'Spring clocks' }).length).toBeGreaterThan(0)
  })
})
