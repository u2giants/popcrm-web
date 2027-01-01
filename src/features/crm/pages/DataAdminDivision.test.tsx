/**
 * @vitest-environment happy-dom
 *
 * Issues #62 and #104: a division rename covers every department and program.
 * It must confirm first with the record count, then run as one command that
 * changes everything or nothing, and refresh both feeds either way.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CrmDepartment, CrmOpportunity } from '@/lib/types'
import { crmFamilies } from '@/features/crm/queryKeys'

const toasts = { error: vi.fn(), success: vi.fn() }
vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

const departments: CrmDepartment[] = [
  { id: 'd1', name: 'Buying', category: null, division: 'Legacy', active: true, customer: null, primary_contact: null },
  { id: 'd2', name: 'Ecommerce', category: null, division: 'Legacy', active: true, customer: null, primary_contact: null },
]
const opportunities: CrmOpportunity[] = [
  {
    id: 'o1',
    name: 'Spring program',
    amount: null,
    close_date: null,
    stage: null,
    program_type: null,
    season_year: null,
    division: 'Legacy',
    production_po_number: null,
    sales_order_number: null,
    hard_delivery_date: null,
    ai_summary: null,
    ai_state: null,
    customer: null,
    contact: null,
    department: null,
    factory: null,
    project: null,
  },
]

vi.mock('@/features/crm/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/crm/queries')>()
  return {
    ...actual,
    useAllContactsQuery: vi.fn(() => ({ data: [], isPending: false })),
    useDepartmentsQuery: vi.fn(() => ({ data: departments, isPending: false })),
    useOpportunitiesQuery: vi.fn(() => ({ data: opportunities, isPending: false })),
    useCustomerPickerQuery: vi.fn(() => ({ data: [], isPending: false })),
    useCustomerBrandsQuery: vi.fn(() => ({ data: [], isPending: false, isError: false })),
    useCustomerDisplayName: vi.fn(() => (value: unknown) =>
      value && typeof value === 'object' ? ((value as { name?: string }).name ?? '') : ''),
  }
})

// Hoisted: the queries mock factory loads the real queries module, which
// imports the api module, so the api mock must not capture late consts.
const { renameDivision } = vi.hoisted(() => ({
  renameDivision: vi.fn(async () => ({ departments: 2, programs: 1 })),
}))
vi.mock('@/features/crm/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/crm/api')>()
  return { ...actual, renameDivision }
})

const { DataAdminPage } = await import('./DataAdminPage')

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
  render(
    <QueryClientProvider client={queryClient}>
      <DataAdminPage />
    </QueryClientProvider>,
  )
  return { queryClient, invalidateSpy }
}

function armRename() {
  // Radix tabs activate on mousedown, not click.
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Divisions' }))
  fireEvent.click(screen.getByText('Select division'))
  // The divisions value list shows the same word as a badge, so pick the button.
  fireEvent.click(screen.getByRole('button', { name: 'Legacy' }))
  fireEvent.change(screen.getByPlaceholderText('Clean division name'), { target: { value: 'Modern' } })
  fireEvent.click(screen.getByRole('button', { name: 'Rename Division' }))
  // The confirm dialog names the exact record count before anything runs.
  expect(screen.getByText('Rename this division?')).toBeTruthy()
  expect(screen.getByText(/3 records — 2 departments and 1 program/)).toBeTruthy()
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(cleanup)

describe('DataAdmin division rename (issue #62)', () => {
  it('confirms with the record count and does not touch records before the confirm', () => {
    renderPage()
    armRename()
    expect(renameDivision).not.toHaveBeenCalled()
  })

  it('a refused rename reports the error, keeps the form and refreshes both feeds', async () => {
    renameDivision.mockRejectedValueOnce(new Error('rpc offline'))
    const { invalidateSpy } = renderPage()
    armRename()
    fireEvent.click(screen.getByRole('button', { name: 'Rename division' }))
    const offlineDescription: unknown = expect.stringContaining('rpc offline')
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith(
      'Could not rename division',
      expect.objectContaining({ description: offlineDescription }),
    ))
    expect(toasts.success).not.toHaveBeenCalled()
    expect((screen.getByPlaceholderText('Clean division name') as HTMLInputElement).value).toBe('Modern')
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: crmFamilies.departments })
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: crmFamilies.opportunities })
  })

  it('renames every record with one command, reports its count and clears the form', async () => {
    renderPage()
    armRename()
    fireEvent.click(screen.getByRole('button', { name: 'Rename division' }))
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith('Renamed division on 3 records'))
    expect(renameDivision.mock.calls).toEqual([['Legacy', 'Modern']])
    expect(toasts.error).not.toHaveBeenCalled()
    expect((screen.getByPlaceholderText('Clean division name') as HTMLInputElement).value).toBe('')
  })
})
