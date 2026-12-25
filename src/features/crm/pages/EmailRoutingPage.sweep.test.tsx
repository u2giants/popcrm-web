/**
 * @vitest-environment happy-dom
 *
 * Issue #119: a department picked for one message carries over to that sender's
 * other unassigned mail. The lists refresh after the first save and once more
 * after all the others, never after each one.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import * as api from '@/features/crm/api'
import { AFFECTED_BY } from '@/features/crm/cacheMap'
import { crmFamilies } from '@/features/crm/queryKeys'
import { fakeCustomer, fakeDepartment, findRow, mockCrmData, renderPage } from '@/test/renderPage'
import type { CrmEmailMessage } from '@/lib/types'
import { EmailRoutingPage } from './EmailRoutingPage'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/crm/api')
vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: null }) }))

it('a sender sweep refreshes each list once', async () => {
  const harbor = fakeCustomer({ id: 'c1', name: 'Harbor Goods', domain: 'harbor.example' })
  mockCrmData({ customers: [harbor], departments: [fakeDepartment({ id: 'd1', name: 'Bedding', retailer: harbor })] })
  vi.mocked(api.fetchCustomerSegment).mockResolvedValue([harbor])
  vi.mocked(api.fetchIngestedDomains).mockResolvedValue([])
  vi.mocked(api.fetchEmailStageCounts).mockResolvedValue({
    needs_company: 0, needs_department: 61, needs_program: 0, routed: 0, skipped: 0, all: 61,
  })
  vi.mocked(api.fetchEmailStagePage).mockResolvedValue([
    {
      id: 'e0',
      subject: 'Message 0',
      sender: 'buyer@harbor.example',
      received_at: '2026-01-01T12:00:00Z',
      routing_status: 'COMPANY_ONLY',
      retailer: harbor,
      department: null,
      opportunity: null,
    } as CrmEmailMessage,
  ])
  vi.mocked(api.fetchSenderDepartmentBacklog).mockResolvedValue(Array.from({ length: 60 }, (_, i) => `other${i}`))
  vi.mocked(api.updateEmailMessage).mockImplementation(async (id) => {
    if (id === 'other30') throw new Error('refused')
  })
  const { queryClient } = renderPage(<EmailRoutingPage />)
  const refresh = vi.spyOn(queryClient, 'invalidateQueries')
  fireEvent.mouseDown(screen.getByRole('tab', { name: /needs department/i }))
  const row = await findRow('Message 0')

  // Editable columns in order: customer, department, program, status.
  fireEvent.click(row.querySelectorAll('[aria-label="Drag to copy down"]')[1].closest('td')!)
  fireEvent.click(screen.getByRole('button', { name: 'Bedding' }))

  await waitFor(() => expect(screen.getByText('1 message could not be routed')).toBeTruthy())
  expect(api.updateEmailMessage).toHaveBeenCalledTimes(61)
  for (const family of AFFECTED_BY.email) {
    expect(refresh.mock.calls.filter(([f]) => f?.queryKey === crmFamilies[family]), family).toHaveLength(2)
  }
})
