/**
 * @vitest-environment happy-dom
 *
 * Owner ruling 2026-12-20: salespeople and sales assistants can switch a
 * potential customer on or off in CRM.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Retailer } from '@/lib/types'

const { mutateAsync, toast } = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  toast: { error: vi.fn(), success: vi.fn() },
}))

vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: { roles: ['administrator'] } }) }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/crm/components/CustomerLogoField', () => ({ CustomerLogoField: () => null }))
vi.mock('@/features/crm/queries', () => ({
  listData: <T,>(data: T[] | undefined): T[] => data ?? [],
  useContactsForCustomerQuery: () => ({ data: [], isError: false, refetch: vi.fn() }),
  useDepartmentsQuery: () => ({ data: [] }),
  useOpportunitiesQuery: () => ({ data: [] }),
  useEmailsForQuery: () => ({ rows: [], isError: false, refetch: vi.fn() }),
  useCustomerIngestedDomainsQuery: () => ({ data: [], isLoading: false, isError: false, refetch: vi.fn() }),
  useUpdateCustomerMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useArchiveCustomerMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSetProspectEnabledMutation: () => ({ mutateAsync, isPending: false }),
}))

const { CustomerDrawer } = await import('./CustomerDrawer')

const prospect = {
  id: 'c1',
  name: 'Walgreens',
  display_name: null,
  domain: 'walgreens.com',
  status: 'inactive',
  customer_status: 'POTENTIAL_CUSTOMER',
} as unknown as Retailer

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('ProspectSwitch', () => {
  it('switches an off prospect on', async () => {
    render(<CustomerDrawer row={prospect} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Switch on' }))
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Walgreens switched on'))
    expect(mutateAsync).toHaveBeenCalledWith({ id: 'c1', enabled: true })
  })

  it('switches an on prospect off and reports a failure', async () => {
    mutateAsync.mockRejectedValueOnce(new Error('nope'))
    render(<CustomerDrawer row={{ ...prospect, status: 'potential' }} onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Switch off' }))
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(mutateAsync).toHaveBeenCalledWith({ id: 'c1', enabled: false })
    expect(toast.success).not.toHaveBeenCalled()
  })

  it.each(['ACTIVE_CUSTOMER', 'OTHER'])('offers no switch for %s', (customer_status) => {
    render(<CustomerDrawer row={{ ...prospect, customer_status }} onClose={() => {}} />)
    expect(screen.queryByRole('button', { name: /^Switch o/ })).toBeNull()
  })

  it.each(['active', 'archived', 'deleted'])('offers no switch while the status is %s', (status) => {
    render(<CustomerDrawer row={{ ...prospect, status } as unknown as Retailer} onClose={() => {}} />)
    expect(screen.queryByRole('button', { name: /^Switch o/ })).toBeNull()
  })
})
