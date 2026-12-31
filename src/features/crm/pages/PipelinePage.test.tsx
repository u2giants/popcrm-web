/**
 * @vitest-environment happy-dom
 *
 * Issue #114: what staff do on the Pipeline board.
 */
import { fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { fakeCustomer, fakeProgram, mockCrmData, renderPage } from '@/test/renderPage'
import { PipelinePage } from './PipelinePage'

vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: { roles: ['administrator'] } }) }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/crm/api')

const harbor = fakeCustomer({ id: 'c1', name: 'Harbor Goods' })
const northwind = fakeCustomer({ id: 'c2', name: 'Northwind Shops' })
const programs = [
  fakeProgram({ id: 'o1', name: 'Harbor spring throws', retailer: harbor, division: 'HOME', program_type: 'SEASONAL' }),
  fakeProgram({ id: 'o2', name: 'Harbor spring clocks', retailer: harbor, division: 'DECOR', program_type: 'SEASONAL' }),
  fakeProgram({ id: 'o3', name: 'Harbor fall throws', retailer: harbor, division: 'HOME', program_type: 'SEASONAL' }),
  fakeProgram({ id: 'o4', name: 'Harbor spring basics', retailer: harbor, division: 'HOME', program_type: 'EVERYDAY' }),
  fakeProgram({ id: 'o5', name: 'Northwind spring throws', retailer: northwind, division: 'HOME', program_type: 'SEASONAL' }),
]

async function pickFilter(placeholder: string, option: string) {
  fireEvent.click(screen.getByRole('button', { name: placeholder }))
  fireEvent.click(await screen.findByRole('button', { name: option }))
}

const shownPrograms = () => programs.map((p) => p.name).filter((name) => screen.queryByText(name!))

describe('PipelinePage', () => {
  it('filters combine', async () => {
    mockCrmData({ customers: [harbor, northwind], programs })
    renderPage(<PipelinePage />)
    await screen.findByText('Harbor spring throws')
    expect(shownPrograms()).toHaveLength(5)

    await pickFilter('Customer', 'Harbor Goods')
    expect(shownPrograms()).not.toContain('Northwind spring throws')
    await pickFilter('Division', 'Home')
    expect(shownPrograms()).not.toContain('Harbor spring clocks')
    await pickFilter('Program', 'Seasonal')
    expect(shownPrograms()).not.toContain('Harbor spring basics')
    fireEvent.change(screen.getByRole('textbox', { name: /Search name/ }), { target: { value: 'spring' } })
    expect(shownPrograms()).toEqual(['Harbor spring throws'])

    // Clear drops the three filters and keeps the search.
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(shownPrograms()).toEqual(programs.map((p) => p.name).filter((name) => name!.includes('spring')))
  })

  it('a program with no stage appears in the first column', async () => {
    mockCrmData({ programs: [fakeProgram({ id: 'o9', name: 'Unstaged idea', stage: null })] })
    renderPage(<PipelinePage />)

    const card = await screen.findByText('Unstaged idea')
    const follows = (a: Node, b: Node) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    // Between the first column's heading and the second's.
    expect(follows(screen.getByText('Directive Received'), card)).toBe(true)
    expect(follows(card, screen.getByText('Design In Progress'))).toBe(true)
  })

  it('clicking a program opens its window', async () => {
    mockCrmData({ customers: [harbor, northwind], programs })
    renderPage(<PipelinePage />)
    await screen.findByText('Harbor fall throws')
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Harbor fall throws/ }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getAllByRole('heading', { name: 'Harbor fall throws' }).length).toBeGreaterThan(0)
  })
})
