/**
 * @vitest-environment happy-dom
 *
 * Issue #104: a department picked for one message carries over to that sender's
 * other unassigned mail in one command, all or none, with one refresh.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import * as api from '@/features/crm/api'
import { AFFECTED_BY } from '@/features/crm/cacheMap'
import { crmFamilies } from '@/features/crm/queryKeys'
import { fakeCustomer, fakeDepartment, findRow, mockCrmData, renderPage } from '@/test/renderPage'
import type { CrmEmailMessage } from '@/lib/types'
import { EmailRoutingPage } from './EmailRoutingPage'
import { itemAt } from '@/test/itemAt'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/crm/api')
vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: null }) }))

beforeEach(() => vi.clearAllMocks())

async function pickBedding() {
  const harbor = fakeCustomer({ id: 'c1', name: 'Harbor Goods', domain: 'harbor.example' })
  mockCrmData({ customers: [harbor], departments: [fakeDepartment({ id: 'd1', name: 'Bedding', customer: harbor })] })
  vi.mocked(api.fetchCustomerSegment).mockResolvedValue([harbor])
  vi.mocked(api.fetchIngestedDomains).mockResolvedValue([])
  vi.mocked(api.fetchEmailStageCounts).mockResolvedValue({
    needs_company: 0, needs_department: 61, needs_program: 0, routed: 0, skipped: 0, all: 61,
  })
  vi.mocked(api.fetchEmailStagePage).mockResolvedValue([
    {
      id: 'e0',
      subject: 'Message 0',
      sender: 'contact@harbor.example',
      received_at: '2026-01-01T12:00:00Z',
      routing_status: 'COMPANY_ONLY',
      customer: harbor,
      department: null,
      opportunity: null,
    } as CrmEmailMessage,
  ])
  const { queryClient } = renderPage(<EmailRoutingPage />)
  const refresh = vi.spyOn(queryClient, 'invalidateQueries')
  fireEvent.mouseDown(screen.getByRole('tab', { name: /needs department/i }))
  const row = await findRow('Message 0')

  // Editable columns in order: customer, department, program, status.
  fireEvent.click(itemAt(row.querySelectorAll('[aria-label="Drag to copy down"]'), 1).closest('td')!)
  fireEvent.click(screen.getByRole('button', { name: 'Bedding' }))
  return { row, refresh }
}

it('files the message and its sender backlog with one command and one refresh', async () => {
  vi.mocked(api.routeSenderBacklog).mockResolvedValue({ message: 1, others: 60 })
  const { refresh } = await pickBedding()

  await waitFor(() => expect(screen.getByText('Routed 60 more messages from this sender')).toBeTruthy())
  expect(vi.mocked(api.routeSenderBacklog).mock.calls).toEqual([['e0', 'd1']])
  expect(api.updateEmailMessage).not.toHaveBeenCalled()
  for (const family of AFFECTED_BY.email) {
    expect(refresh.mock.calls.filter(([f]) => f?.queryKey === crmFamilies[family]), family).toHaveLength(1)
  }
})

it('a refused command reports the error and puts the row back', async () => {
  vi.mocked(api.routeSenderBacklog).mockRejectedValue(new Error('refused'))
  const { row } = await pickBedding()

  await waitFor(() => expect(screen.getByText('Could not save change')).toBeTruthy())
  expect(api.updateEmailMessage).not.toHaveBeenCalled()
  await waitFor(() => expect(row.textContent).not.toContain('Bedding'))
})
