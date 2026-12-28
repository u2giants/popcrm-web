/**
 * @vitest-environment happy-dom
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DataAdminPage } from './DataAdminPage'

const feeds = vi.hoisted(() => ({
  fetchAllContacts: vi.fn(async () => []),
  fetchDepartments: vi.fn(async () => []),
  fetchOpportunities: vi.fn(async () => []),
  fetchCustomerPickerList: vi.fn(async () => []),
  fetchCustomerBrands: vi.fn(async () => []),
}))

vi.mock('@/features/crm/api', () => feeds)
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

function openPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(<QueryClientProvider client={client}><DataAdminPage /></QueryClientProvider>)
}

function openTab(name: string) {
  fireEvent.mouseDown(screen.getByRole('tab', { name }))
}

it('opens Logos and Divisions without fetching all contacts or loading unvisited divisions early', async () => {
  openPage()
  openTab('Logos')
  expect(await screen.findByText('No customers found')).toBeTruthy()
  expect(feeds.fetchOpportunities).not.toHaveBeenCalled()
  expect(feeds.fetchAllContacts).not.toHaveBeenCalled()

  openTab('Divisions')
  expect(await screen.findByText('Current Divisions')).toBeTruthy()
  expect(feeds.fetchOpportunities).toHaveBeenCalledTimes(1)
  expect(feeds.fetchAllContacts).not.toHaveBeenCalled()
})

it('keeps Logos usable when Contact Values fails and retries the failed list on its own', async () => {
  feeds.fetchAllContacts.mockRejectedValueOnce(new Error('Contacts unavailable'))
    .mockRejectedValueOnce(new Error('Contacts still unavailable'))
  openPage()
  openTab('Contact Values')
  expect(await screen.findByRole('button', { name: 'Retry' })).toBeTruthy()

  openTab('Logos')
  expect(await screen.findByText('No customers found')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()

  openTab('Contact Values')
  fireEvent.click(await screen.findByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('Current Contact Values')).toBeTruthy()
  expect(feeds.fetchAllContacts).toHaveBeenCalledTimes(3)
  await waitFor(() => expect(feeds.fetchCustomerPickerList).toHaveBeenCalledTimes(1))
})
