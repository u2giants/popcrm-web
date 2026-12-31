/** @vitest-environment happy-dom */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// A minimal api/crm backend: the list view, and email updates with their filters.
const state = vi.hoisted(() => ({
  rows: [] as Record<string, unknown>[],
  updates: [] as { patch: Record<string, unknown>; filters: string[] }[],
  matched: true,
}))

vi.mock('@/lib/supabase', () => ({
  supabase: {
    schema: () => ({
      from: () => {
        const list = {
          select: () => list,
          order: () => list,
          range: async () => ({ data: state.rows, error: null }),
        }
        return {
          ...list,
          update: (patch: Record<string, unknown>) => {
            const filters: string[] = []
            const write = {
              eq: (column: string, value: string) => { filters.push(`${column}=${value}`); return write },
              or: (clause: string) => { filters.push(clause); return write },
              select: async () => {
                state.updates.push({ patch, filters })
                return { data: state.matched ? [{ id: 'e1' }] : [], error: null }
              },
            }
            return write
          },
        }
      },
    }),
  },
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

const { EmailSuggestionsPanel } = await import('./EmailSuggestionsPanel')

const base = {
  id: 'e1', subject: 'Spring order', sender: 'someone@else.example', recipients: null, received_at: '2026-12-30T15:00:00Z',
  body_preview: 'See below', routing_status: 'COMPANY_ONLY', routing_method: 'EMAIL_DOMAIN', company_id: 'c1', department_id: null,
}
const program = {
  ...base, suggestion_method: 'PO_NUMBER', suggested_company_id: 'c2', suggested_company_name: 'Customer B',
  suggested_department_id: 'd2', suggested_department_name: 'Toys', suggested_opportunity_id: 'p2', suggested_opportunity_name: 'Spring line',
}
const customer = {
  ...base, company_id: null, routing_status: 'UNROUTED', routing_method: null, suggestion_method: 'THREAD_EMAIL_DOMAIN',
  suggested_company_id: 'c2', suggested_company_name: 'Customer B', suggested_department_id: null, suggested_department_name: null,
  suggested_opportunity_id: null, suggested_opportunity_name: null,
}
const GUARD = 'routing_method.is.null,routing_method.neq.MANUAL'

function renderPanel(query = '') {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <EmailSuggestionsPanel query={query} />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  state.rows = [program]
  state.updates = []
  state.matched = true
  vi.clearAllMocks()
})
afterEach(cleanup)

describe('email suggestions', () => {
  it('shows what is suggested and how it was found', async () => {
    renderPanel()
    expect(await screen.findByText('Customer B → Toys → Spring line')).toBeTruthy()
    expect(screen.getByText('Found by: PO number')).toBeTruthy()
    expect(state.updates).toEqual([])
  })

  it('accept files the email as a manual choice and closes the suggestion', async () => {
    renderPanel()
    fireEvent.click(await screen.findByRole('button', { name: 'Accept suggestion for Spring order' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Email filed'))
    expect(state.updates).toEqual([{
      patch: {
        company_id: 'c2', department_id: 'd2', opportunity_id: 'p2', routing_status: 'ROUTED', routing_method: 'MANUAL',
        suggested_company_id: null, suggested_opportunity_id: null, suggestion_method: null, suggestion_state: null,
      },
      filters: ['id=e1', 'suggestion_state=PENDING', 'suggested_opportunity_id=p2', GUARD],
    }])
  })

  it('accepting a customer files the customer only', async () => {
    state.rows = [customer]
    renderPanel()
    fireEvent.click(await screen.findByRole('button', { name: /^Accept/ }))
    await waitFor(() => expect(state.updates).toHaveLength(1))
    expect(state.updates[0]!.patch).toMatchObject({
      company_id: 'c2', department_id: null, opportunity_id: null, routing_status: 'COMPANY_ONLY', routing_method: 'MANUAL',
    })
    expect(state.updates[0]!.filters).toContain('suggested_company_id=c2')
  })

  it('reject keeps the filing and only marks the suggestion', async () => {
    renderPanel()
    fireEvent.click(await screen.findByRole('button', { name: 'Reject suggestion for Spring order' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Suggestion rejected'))
    expect(state.updates[0]!.patch).toEqual({ suggestion_state: 'REJECTED' })
  })

  it('says so when the suggestion was already decided', async () => {
    state.matched = false
    renderPanel()
    fireEvent.click(await screen.findByRole('button', { name: /^Accept/ }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('searches, and says when nothing waits', async () => {
    renderPanel('nothing like it')
    expect(await screen.findByText('No suggestions match your search.')).toBeTruthy()
  })
})
