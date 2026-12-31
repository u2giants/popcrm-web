/**
 * @vitest-environment happy-dom
 *
 * #59: the Meetings tile counted meetings customer-wide but matched empty
 * customer id to empty customer id, so a program with no customer showed the
 * count of every unlinked meeting. It is now labeled "Customer meetings" and
 * shows an em dash when the program has no customer.
 *
 * #40: the Emails tile reads the scoped hook's server total instead of the
 * matched rows inside the company-wide newest-500 feed, and shows an em dash
 * (never a false 0) when the count query fails.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CrmMeetingNote, CrmOpportunity } from '@/lib/types'

vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: { roles: ['administrator'] } }) }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

type EmailsForStub = {
  rows: { id: string; subject?: string; sender?: string }[]
  total: number | null
  isLoading: boolean
  isError: boolean
  refetch: () => void
}

// Records the hook arguments so tests can pin the scoped filter (#40);
const emailsForQuery = vi.fn<(filter: unknown, limit: number) => EmailsForStub>()
emailsForQuery.mockReturnValue({
  rows: [],
  total: 0,
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
})

type ListStub = { data: { id: string; opportunity: string }[] | undefined }
const notesQuery = vi.fn<() => ListStub>(() => ({ data: [] }))
const tasksQuery = vi.fn<() => ListStub>(() => ({ data: [] }))

vi.mock('@/features/crm/api', () => ({ askOpportunityAi: vi.fn() }))
vi.mock('@/features/crm/queries', () => ({
  listData: <T,>(data: T[] | undefined): T[] => data ?? [],
  useEmailsForQuery: (...args: unknown[]) => emailsForQuery(...(args as Parameters<typeof emailsForQuery>)),
  useMeetingsQuery: vi.fn(() => ({
    data: [
      { id: 'm1', name: 'Acme sync', retailer: 'r1' },
      { id: 'm2', name: 'Unlinked sync', retailer: null },
      { id: 'm3', name: 'Other retailer sync', retailer: 'r2' },
    ] as CrmMeetingNote[],
  })),
  useNotesQuery: () => notesQuery(),
  useTasksQuery: () => tasksQuery(),
  useSetOpportunityStageMutation: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useCreateNoteMutation: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useArchiveOpportunityMutation: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
}))

const { OpportunityModal } = await import('./OpportunityModal')

afterEach(() => {
  cleanup()
  emailsForQuery.mockReset()
  emailsForQuery.mockReturnValue(stub({}))
  notesQuery.mockReturnValue({ data: [] })
  tasksQuery.mockReturnValue({ data: [] })
})

const countTile = (label: string) => {
  const el = screen.getByText(label)
  return el.parentElement?.querySelector('.text-lg')?.textContent
}

const program = (overrides: Partial<CrmOpportunity> = {}) =>
  ({ id: 'o1', name: 'Program', retailer: 'r1', stage: 'BUYER_REVIEW', ...overrides }) as unknown as CrmOpportunity

const stub = (overrides: Partial<EmailsForStub>): EmailsForStub => ({
  rows: [],
  total: 0,
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
  ...overrides,
})

describe('OpportunityModal meetings count (#59)', () => {
  it('counts only the program customer\'s meetings', () => {
    render(<OpportunityModal row={program()} onClose={vi.fn()} />)
    expect(screen.getByText('Customer meetings')).toBeTruthy()
    expect(countTile('Customer meetings')).toBe('1')
  })

  it('shows an em dash instead of counting unlinked meetings when the program has no customer', () => {
    render(<OpportunityModal row={program({ retailer: null })} onClose={vi.fn()} />)
    expect(countTile('Customer meetings')).toBe('—')
  })
})

describe('OpportunityModal emails count (#40)', () => {
  it('reads the count from the scoped program query’s server total', () => {
    emailsForQuery.mockReturnValue(stub({ total: 7 }))
    render(<OpportunityModal row={program()} onClose={vi.fn()} />)
    expect(emailsForQuery).toHaveBeenCalledWith({ opportunityId: 'o1' }, 1)
    expect(countTile('Emails')).toBe('7')
  })

  it('shows an em dash, not 0, when the scoped count query fails', () => {
    emailsForQuery.mockReturnValue(stub({ total: null, isError: true }))
    render(<OpportunityModal row={program()} onClose={vi.fn()} />)
    expect(countTile('Emails')).toBe('—')
  })
})

describe('OpportunityModal notes and tasks counts', () => {
  it('counts only this program’s notes and tasks', () => {
    notesQuery.mockReturnValue({ data: [{ id: 'n1', opportunity: 'o1' }, { id: 'n2', opportunity: 'o2' }] })
    tasksQuery.mockReturnValue({ data: [{ id: 't1', opportunity: 'o1' }, { id: 't2', opportunity: 'o1' }] })
    render(<OpportunityModal row={program()} onClose={vi.fn()} />)
    expect(countTile('Notes')).toBe('1')
    expect(countTile('Tasks')).toBe('2')
  })

  it('shows a dash when a count could not load', () => {
    notesQuery.mockReturnValue({ data: undefined })
    tasksQuery.mockReturnValue({ data: undefined })
    render(<OpportunityModal row={program()} onClose={vi.fn()} />)
    expect(countTile('Notes')).toBe('—')
    expect(countTile('Tasks')).toBe('—')
    // The Activity header must not claim zero either.
    expect(screen.getByText('Activity').nextElementSibling?.textContent).toBe('—')
    expect(screen.queryByText('No activity yet for this program.')).toBeNull()
  })
})
