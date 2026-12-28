import type { CrmContact } from '@/features/crm/contact'
/**
 * @vitest-environment happy-dom
 *
 * Issue #35: a department delete is two clicks (confirm dialog), and a
 * department still referenced by contacts, programs, emails, meetings, notes
 * or tasks is refused by the database with the exact counts — nothing is
 * deleted and the cache is left unchanged. The check and the delete are one
 * command (issue #104).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CrmDepartment, Retailer } from '@/lib/types'
import { supabase } from '@/lib/supabase'
import { crmKeys } from '@/features/crm/queries'

const toasts = { error: vi.fn(), success: vi.fn() }
vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

const departments: CrmDepartment[] = [
  { id: 'd1', name: 'Buying', category: null, division: null, active: true, retailer: null, primary_buyer: null },
  { id: 'd2', name: 'Ecommerce', category: null, division: null, active: false, retailer: null, primary_buyer: null },
]

// Per-test feeds for the customer-scoped contact picker (issue #56 step 2).
const feeds = vi.hoisted(() => ({ buyers: [] as CrmContact[], retailers: [] as Retailer[] }))

vi.mock('@/features/crm/queries', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/crm/queries')>()
  return {
    ...actual,
    useAllContactsQuery: vi.fn(() => ({ data: feeds.buyers, isPending: false })),
    useDepartmentsQuery: vi.fn(() => ({ data: departments, isPending: false })),
    useOpportunitiesQuery: vi.fn(() => ({ data: [], isPending: false })),
    useCustomerPickerQuery: vi.fn(() => ({ data: feeds.retailers, isPending: false })),
    useCustomerBrandsQuery: vi.fn(() => ({ data: [], isPending: false, isError: false })),
    useCustomerDisplayName: vi.fn(() => (value: unknown) =>
      value && typeof value === 'object' ? ((value as { name?: string }).name ?? '') : ''),
  }
})

// Records the commands sent, so the real api.ts deleteDepartment runs end-to-end.
const { createDepartment, updateDepartment } = vi.hoisted(() => ({
  createDepartment: vi.fn(),
  updateDepartment: vi.fn(),
}))

vi.mock('@/features/crm/api', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/features/crm/api')>(),
  createDepartment,
  updateDepartment,
}))

const commands: [string, unknown][] = []

function databaseAnswers(error: unknown) {
  commands.length = 0
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ;(supabase as any).schema = () => ({
    rpc: (name: string, args: unknown) => {
      commands.push([name, args])
      return Promise.resolve({ data: null, error })
    },
  })
}

const inUse = (counts: object) => ({
  code: '23503',
  message: 'crm: department is still in use',
  details: JSON.stringify({ contacts: 0, programs: 0, emails: 0, meetings: 0, notes: 0, tasks: 0, ...counts }),
})

const { DataAdminPage } = await import('./DataAdminPage')

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  queryClient.setQueryData(crmKeys.departments(-1), departments)
  render(
    <QueryClientProvider client={queryClient}>
      <DataAdminPage />
    </QueryClientProvider>,
  )
  return queryClient
}

function openDeleteConfirm() {
  fireEvent.click(screen.getByText('Buying'))
  fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
  // The confirm dialog names the department; nothing is deleted on one click.
  expect(screen.getByText('Delete this department?')).toBeTruthy()
}

beforeEach(() => {
  vi.clearAllMocks()
  feeds.buyers = []
  feeds.retailers = []
})

afterEach(cleanup)

describe('DataAdmin departments delete (issue #35)', () => {
  it('is two clicks: nothing is deleted until the confirm dialog says so', () => {
    databaseAnswers(null)
    renderPage()
    openDeleteConfirm()
    expect(commands).toHaveLength(0)
  })

  it('deletes an unreferenced department with one command', async () => {
    databaseAnswers(null)
    const queryClient = renderPage()
    openDeleteConfirm()
    fireEvent.click(screen.getByRole('button', { name: 'Delete department' }))
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith('Department deleted'))
    expect(commands).toEqual([['crm_delete_department', { p_department_id: 'd1' }]])
    expect(queryClient.getQueryData<CrmDepartment[]>(crmKeys.departments(-1))?.map((d) => d.id)).toEqual(['d2'])
  })

  it('refuses an in-use department with the exact counts and leaves the cache unchanged', async () => {
    databaseAnswers(inUse({ contacts: 1, emails: 3 }))
    const queryClient = renderPage()
    openDeleteConfirm()
    fireEvent.click(screen.getByRole('button', { name: 'Delete department' }))
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith('Department not deleted — it is still in use', {
      description: 'Still referenced by 1 contact and 3 emails. Reassign those records to another department first.',
    }))
    expect(queryClient.getQueryData<CrmDepartment[]>(crmKeys.departments(-1))?.map((d) => d.id)).toEqual(['d1', 'd2'])
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete department' })).toBeNull())
  })

  it.each([
    ['a missing permission', { code: '42501', message: 'crm: not authorized', details: '' }],
    ['a refusal without readable counts', { code: '23503', message: 'still referenced', details: 'Key is still referenced' }],
  ])('reports %s as an error and keeps the row', async (_case, error) => {
    databaseAnswers(error)
    const queryClient = renderPage()
    openDeleteConfirm()
    fireEvent.click(screen.getByRole('button', { name: 'Delete department' }))
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith('Could not delete department', expect.anything()))
    expect(toasts.success).not.toHaveBeenCalled()
    expect(queryClient.getQueryData<CrmDepartment[]>(crmKeys.departments(-1))?.map((d) => d.id)).toEqual(['d1', 'd2'])
  })
})

describe('DataAdmin department contact picker is customer-scoped (issue #56)', () => {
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
  const buyer = (id: string, name: string, retailer: Retailer): CrmContact => ({
    id,
    name,
    first_name: null,
    last_name: null,
    email: null,
    phone: null,
    job_title: null,
    scope: null,
    retailer,
    department: null,
  })

  function openDepartmentForm() {
    feeds.retailers = [acme, globex]
    feeds.buyers = [buyer('b1', 'Ann Acme', acme), buyer('b2', 'Bob Globex', globex)]
    renderPage()
    fireEvent.click(screen.getByText('Buying'))
    expect(screen.getByText('Edit Department')).toBeTruthy()
  }

  it('offers only the selected customer\'s contacts once a customer is set', () => {
    openDepartmentForm()
    fireEvent.click(screen.getByText('Select customer'))
    fireEvent.click(screen.getByText('Acme'))
    fireEvent.click(screen.getByText('Select contact'))
    // Acme's contact is offered; Globex's contact is not.
    expect(screen.getByText('Ann Acme')).toBeTruthy()
    expect(screen.queryByText('Bob Globex')).toBeNull()
  })

  it('drops a primary contact that no longer belongs when the customer changes', () => {
    openDepartmentForm()
    fireEvent.click(screen.getByText('Select customer'))
    fireEvent.click(screen.getByText('Acme'))
    fireEvent.click(screen.getByText('Select contact'))
    fireEvent.click(screen.getByText('Ann Acme'))
    expect(screen.getByText('Ann Acme')).toBeTruthy()
    // Switching the customer to Globex drops Ann from the form.
    fireEvent.click(screen.getByText('Acme'))
    fireEvent.click(screen.getByText('Globex'))
    expect(screen.queryByText('Ann Acme')).toBeNull()
    fireEvent.click(screen.getByText('Select contact'))
    expect(screen.getByText('Bob Globex')).toBeTruthy()
    expect(screen.queryByText('Ann Acme')).toBeNull()
  })
})


describe('Data Admin department form', () => {
  const nameInput = () => screen.getByPlaceholderText<HTMLInputElement>('Buying, Seasonal, Ecommerce...')

  it('creates an active department with a trimmed name', async () => {
    createDepartment.mockResolvedValueOnce({ ...departments[0], id: 'd3', name: 'Seasonal' })
    const client = renderPage()
    fireEvent.change(nameInput(), { target: { value: ' Seasonal ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith('Department created'))
    expect(createDepartment).toHaveBeenCalledWith({
      name: 'Seasonal', retailer: null, primary_buyer: null, category: null, division: null, active: true,
    })
    expect(client.getQueryData<CrmDepartment[]>(crmKeys.departments(-1))).toContainEqual(
      expect.objectContaining({ id: 'd3', name: 'Seasonal', active: true }),
    )
    expect(nameInput().value).toBe('')
  })

  it.each(['', '   '])('requires a name when it is %j', (name) => {
    renderPage()
    fireEvent.change(nameInput(), { target: { value: name } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(toasts.error).toHaveBeenCalledWith('Department name is required')
    expect(createDepartment).not.toHaveBeenCalled()
  })

  it('editing an inactive department leaves it inactive', async () => {
    const client = renderPage()
    fireEvent.click(screen.getByText('Ecommerce'))
    fireEvent.change(nameInput(), { target: { value: 'Web Sales' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(toasts.success).toHaveBeenCalledWith('Department updated'))
    expect(updateDepartment).toHaveBeenCalledWith('d2', expect.objectContaining({ name: 'Web Sales', active: false }))
    expect(client.getQueryData<CrmDepartment[]>(crmKeys.departments(-1))).toContainEqual(
      expect.objectContaining({ id: 'd2', name: 'Web Sales', active: false }),
    )
  })

  it('an unsaved department form survives changing tabs', () => {
    renderPage()
    fireEvent.change(nameInput(), { target: { value: 'Unfinished department' } })
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Logos' }))
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull()
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Departments' }))
    expect(nameInput().value).toBe('Unfinished department')
    expect(createDepartment).not.toHaveBeenCalled()
  })
})
