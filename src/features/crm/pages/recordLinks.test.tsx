/**
 * @vitest-environment happy-dom
 *
 * Issue #130: a search result opens its record even when it belongs to a tab
 * that is not on screen.
 */
import { screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import * as api from '@/features/crm/api'
import type { CrmEmailMessage } from '@/lib/types'
import { fakeContact, fakeCustomer, mockCrmData, renderPage } from '@/test/renderPage'
import { ContactsPage } from './ContactsPage'
import { CustomersPage } from './CustomersPage'
import { EmailRoutingPage } from './EmailRoutingPage'
import { NotesPage } from './NotesPage'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/crm/api')
vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: { roles: ['administrator'] } }) }))
vi.mock('@/features/crm/components/DomainRoutingPanel', () => ({
  DomainRoutingPanel: () => null,
  useUnroutedCustomerDomains: () => [],
}))

const id = '00000000-0000-4000-8000-000000000001'

it('Email Routing opens a filed email from the Domains tab', async () => {
  mockCrmData({})
  const filed: CrmEmailMessage = {
    id,
    subject: 'Filed long ago',
    sender: 'contact@shop.example',
    recipients: null,
    received_at: null,
    routing_status: 'ROUTED',
    routing_method: null,
    body_preview: null,
    customer: null,
    department: null,
    opportunity: null,
  }
  vi.mocked(api.fetchEmailStagePage).mockResolvedValue([])
  vi.mocked(api.fetchContactsByEmail).mockResolvedValue([])
  vi.mocked(api.fetchEmailById).mockResolvedValue(filed)
  renderPage(<EmailRoutingPage />, { path: `/email?message=${id}` })
  expect(await screen.findByRole('dialog', { name: 'Filed long ago' })).toBeTruthy()
})

it('Customers opens a company that is not a customer from the Customers tab', async () => {
  mockCrmData({})
  vi.mocked(api.fetchCustomerSegment).mockResolvedValue([
    fakeCustomer({ id, name: 'Not A Customer Co', customer_status: 'OTHER' }),
  ])
  vi.mocked(api.fetchIngestedDomains).mockResolvedValue([])
  vi.mocked(api.fetchCustomerIngestedDomains).mockResolvedValue([])
  vi.mocked(api.fetchCustomerCounts).mockResolvedValue(new Map())
  vi.mocked(api.fetchEmailsFor).mockResolvedValue({ rows: [], total: 0 })
  renderPage(<CustomersPage />, { path: `/customers?retailer=${id}` })
  expect(await screen.findByRole('dialog', { name: 'Not A Customer Co' })).toBeTruthy()
  // Already in the loaded list of all companies.
  expect(api.fetchCustomerById).not.toHaveBeenCalled()
})

it('Contacts opens a contact in Triage from the Cust Contacts tab', async () => {
  mockCrmData({})
  vi.mocked(api.fetchMeetingNotes).mockResolvedValue([])
  vi.mocked(api.fetchContactById).mockResolvedValue(fakeContact({ id, name: 'Sam Fox' }))
  renderPage(<ContactsPage />, { path: `/contacts?contact=${id}` })
  expect(await screen.findByRole('dialog', { name: 'Sam Fox' })).toBeTruthy()
})

it('a screen that loads every record says when one is gone', async () => {
  mockCrmData({})
  renderPage(<NotesPage />, { path: `/notes?note=${id}` })
  expect(await screen.findByText('This record is no longer available.')).toBeTruthy()
})
