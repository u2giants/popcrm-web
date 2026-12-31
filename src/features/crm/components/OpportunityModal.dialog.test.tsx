/**
 * @vitest-environment happy-dom
 *
 * #117: the program window sits on the shared dialog, so it has a name, keeps
 * the keyboard, and gives focus back to whatever opened it.
 */
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CrmOpportunity } from '@/lib/types'

vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: { roles: ['administrator'] } }) }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

const { askOpportunityAi } = vi.hoisted(() => ({ askOpportunityAi: vi.fn() }))
vi.mock('@/features/crm/api', () => ({ askOpportunityAi }))
vi.mock('@/features/crm/queries', () => ({
  listData: <T,>(data: T[] | undefined): T[] => data ?? [],
  useEmailsForQuery: vi.fn(() => ({ rows: [], total: 0, isLoading: false, isError: false, refetch: vi.fn() })),
  useMeetingsQuery: vi.fn(() => ({ data: [] })),
  useNotesQuery: vi.fn(() => ({ data: [] })),
  useTasksQuery: vi.fn(() => ({ data: [] })),
  useCreateNoteMutation: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useSetOpportunityStageMutation: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useArchiveOpportunityMutation: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
}))

const { OpportunityModal } = await import('./OpportunityModal')

afterEach(() => {
  cleanup()
  askOpportunityAi.mockReset()
})

const program = { id: 'o1', name: 'Spring Program', stage: 'BUYER_REVIEW' } as unknown as CrmOpportunity

function Page() {
  const [row, setRow] = useState<CrmOpportunity | null>(null)
  return (
    <>
      <button onClick={() => setRow(program)}>Open row</button>
      <OpportunityModal row={row} onClose={() => setRow(null)} />
    </>
  )
}

function openFromRow() {
  render(<Page />)
  const opener = screen.getByRole('button', { name: 'Open row' })
  opener.focus()
  fireEvent.click(opener)
  return opener
}

const pressEscape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
const programWindow = () => screen.queryByRole('dialog', { name: 'Spring Program', hidden: true })

describe('OpportunityModal dialog (#117)', () => {
  it('Escape closes the window and returns focus', async () => {
    const opener = openFromRow()
    expect(programWindow()?.contains(document.activeElement)).toBe(true)

    pressEscape()

    expect(programWindow()).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(opener))
  })

  it('Escape closes only the removal confirmation first', async () => {
    openFromRow()
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText('Remove this program?')).toBeTruthy()

    pressEscape()
    await waitFor(() => expect(screen.queryByText('Remove this program?')).toBeNull())
    expect(programWindow()).toBeTruthy()

    pressEscape()
    await waitFor(() => expect(programWindow()).toBeNull())
  })

  it('clicking a toast keeps the window open; clicking the backdrop closes it', async () => {
    const onClose = vi.fn()
    render(<OpportunityModal row={program} onClose={onClose} />)
    const toast = document.body.appendChild(document.createElement('div'))
    toast.setAttribute('data-sonner-toast', '')
    toast.getBoundingClientRect = () => new DOMRect(100, 100, 50, 50)
    // The dialog starts listening for outside clicks one tick after it opens.
    await new Promise((resolve) => setTimeout(resolve, 0))

    const backdrop = document.querySelector('[data-slot=dialog-overlay]')!
    fireEvent.pointerDown(backdrop, { clientX: 120, clientY: 120 })
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.pointerDown(backdrop, { clientX: 10, clientY: 10 })
    expect(onClose).toHaveBeenCalledTimes(1)
    toast.remove()
  })

  it('the window is announced by the program name', () => {
    render(<OpportunityModal row={program} onClose={vi.fn()} />)
    expect(screen.getByRole('dialog', { name: 'Spring Program' })).toBeTruthy()
  })

  it('Ask AI with an empty box moves to the question', () => {
    render(<OpportunityModal row={program} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Ask AI' }))
    expect(document.activeElement).toBe(screen.getByPlaceholderText('Ask AI'))
    expect(askOpportunityAi).not.toHaveBeenCalled()
  })

  it('shows each detail once', () => {
    render(<OpportunityModal row={program} onClose={vi.fn()} />)
    for (const field of ['Customer', 'Poppim project', 'Program type', 'Season / year', 'Division', 'Close date', 'Est. value', 'Factory']) {
      expect(screen.getAllByText(field)).toHaveLength(1)
    }
  })
})
