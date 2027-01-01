/**
 * @vitest-environment happy-dom
 *
 * Issue #115: dragging a department down over several messages is a bulk edit.
 * It must change only the rows dragged over, never the rest of each sender's
 * mail. Copying to a single row is still one manual edit, which does carry
 * over to that sender's other unassigned messages.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import type { CrmEmailMessage } from '@/lib/types'
import { itemAt } from '@/test/itemAt'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/auth/auth', () => ({ useAuth: vi.fn(() => ({ user: null })) }))
vi.mock('@/features/crm/components/EmailDrawer', () => ({ EmailDrawer: () => null }))
vi.mock('@/features/crm/components/DomainRoutingPanel', () => ({
  DomainRoutingPanel: () => null,
  useUnroutedCustomerDomains: () => [],
}))

const mocks = vi.hoisted(() => ({
  emails: [] as CrmEmailMessage[],
  updated: [] as string[],
  swept: [] as string[],
}))

vi.mock('@/features/crm/api', () => ({ fetchEmailById: async () => null }))
vi.mock('@/features/crm/queries', () => {
  const customers = [{ id: 'c1', name: 'Acme', domain: 'acme.example', routing_aliases: null }]
  const departments = [{ id: 'd1', name: 'Toys', customer: 'c1' }]
  return {
    listData: (data: unknown) => data ?? [],
    useCustomerDisplayName: () => () => 'Acme',
    useCustomerBrandMap: () => new Map(),
    useEmailSuggestionsQuery: () => ({ data: [] }),
    useEmailStageCountsQuery: () => ({ data: null }),
    useEmailStagePageQuery: () => ({ data: mocks.emails, isPending: false, isError: false, refetch: vi.fn() }),
    useDepartmentsQuery: () => ({ data: departments }),
    useCustomerPickerQuery: () => ({ data: customers }),
    useOpportunitiesQuery: () => ({ data: [] }),
    useCustomersQuery: () => ({ data: customers }),
    useFirefliesHealth: () => ({ data: true }),
    useRouteSenderBacklogMutation: () => ({
      mutateAsync: async ({ id, departmentId }: { id: string; departmentId: string }) => {
        mocks.swept.push(`${id}:${departmentId}`)
        return { message: 1, others: 1 }
      },
    }),
    useUpdateEmailMutation: () => ({
      mutateAsync: async ({ id }: { id: string }) => {
        mocks.updated.push(id)
      },
    }),
  }
})

const { EmailRoutingPage } = await import('./EmailRoutingPage')

const queryClient = new QueryClient()
const page = () => (
  <QueryClientProvider client={queryClient}>
    <MemoryRouter><EmailRoutingPage /></MemoryRouter>
  </QueryClientProvider>
)

const email = (n: number, department: string | null) =>
  ({
    id: `e${n}`,
    subject: `Message ${n}`,
    sender: `contact${n}@acme.example`,
    recipients: null,
    // Newest first, so the table shows them in number order.
    received_at: `2026-01-0${9 - n}T12:00:00Z`,
    routing_status: 'COMPANY_ONLY',
    routing_method: null,
    body_preview: null,
    customer: 'c1',
    department,
    opportunity: null,
  }) as CrmEmailMessage

/** Drags the first message's department down to the given row and lets go. */
function dragDepartmentTo(index: number) {
  mocks.emails = [email(1, 'd1'), email(2, null), email(3, null)]
  render(page())
  fireEvent.mouseDown(screen.getByRole('tab', { name: /needs department/i }))
  const first = screen.getByText('Message 1').closest('tr')!
  // Editable columns in order: customer, department, program, status.
  const handle = itemAt(first.querySelectorAll('[aria-label="Drag to copy down"]'), 1)
  vi.spyOn(document, 'elementFromPoint').mockReturnValue(
    document.querySelector(`td[data-row-index="${index}"]`),
  )
  fireEvent.mouseDown(handle)
  fireEvent.mouseMove(window, { clientX: 20, clientY: 20 })
  fireEvent.mouseUp(window)
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

describe('Email Routing drag-copy of departments (issue #115)', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    mocks.updated.length = 0
    mocks.swept.length = 0
  })

  it('a drag-copy of departments does not sweep each sender', async () => {
    dragDepartmentTo(2)
    await waitFor(() => expect(mocks.updated).toContain('e3'))
    await settle()
    expect(mocks.updated).toEqual(['e2', 'e3'])
    expect(mocks.swept).toEqual([])
  })

  it('copying a department to one message still carries over to its sender', async () => {
    dragDepartmentTo(1)
    await waitFor(() => expect(mocks.swept).toEqual(['e2:d1']))
    expect(mocks.updated).toEqual([])
  })
})
