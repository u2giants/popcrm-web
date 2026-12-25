/**
 * Shared page-test helper (issue #114).
 *
 * A page test fakes only the data calls, so the real hooks, cache and messages
 * run too. Every test file that uses this must start with:
 *
 *   @vitest-environment happy-dom
 *   vi.mock('@/lib/supabase', () => ({ supabase: {} }))
 *   vi.mock('@/features/crm/api')
 *
 * Vitest only honours those two calls when they are in the test file itself.
 * The first keeps tests off the live database; the second replaces every data
 * call with an empty fake, which `mockCrmData` then fills.
 *
 * This repository is public: use invented names and `.example` addresses only.
 */
import type { ReactElement } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { Toaster, toast } from 'sonner'
import { afterEach, beforeEach, vi } from 'vitest'
import * as api from '@/features/crm/api'
import type { CrmContact } from '@/features/crm/contact'
import { idOf } from '@/features/crm/format'
import type { CrmDepartment, CrmNote, CrmOpportunity, Retailer } from '@/lib/types'

beforeEach(() => {
  // No test may reach a live address, such as the Fireflies health check.
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })))
  // Failure cases log on purpose; keep the test output readable.
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  toast.dismiss()
  cleanup()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

export function fakeCustomer(values: Partial<Retailer> & { id: string; name: string }): Retailer {
  return {
    display_name: null,
    status: 'active',
    domain: null,
    logo_url: null,
    customer_status: 'ACTIVE_CUSTOMER',
    chain_type: null,
    routing_aliases: null,
    ...values,
  }
}

export function fakeContact(values: Partial<CrmContact> & { id: string; name: string }): CrmContact {
  return {
    first_name: null,
    last_name: null,
    email: `${values.id}@shop.example`,
    phone: null,
    job_title: null,
    scope: null,
    retailer: null,
    department: null,
    ...values,
  }
}

export function fakeDepartment(values: Partial<CrmDepartment> & { id: string; name: string }): CrmDepartment {
  return { category: null, division: null, active: true, retailer: null, primary_buyer: null, ...values }
}

export function fakeProgram(values: Partial<CrmOpportunity> & { id: string; name: string }): CrmOpportunity {
  return {
    amount: null,
    close_date: null,
    stage: 'BUYER_REVIEW',
    program_type: null,
    season_year: null,
    division: null,
    production_po_number: null,
    sales_order_number: null,
    hard_delivery_date: null,
    ai_summary: null,
    ai_state: null,
    retailer: null,
    contact: null,
    department: null,
    factory: null,
    project: null,
    ...values,
  }
}

export function fakeNote(values: Partial<CrmNote> & { id: string }): CrmNote {
  return {
    title: null,
    body: null,
    action_items: null,
    source: 'MANUAL',
    fireflies_transcript_id: null,
    retailer: null,
    contact: null,
    opportunity: null,
    department: null,
    ...values,
  }
}

export interface FakeCrmData {
  customers?: Retailer[]
  contacts?: CrmContact[]
  departments?: CrmDepartment[]
  programs?: CrmOpportunity[]
  notes?: CrmNote[]
}

/** Answer the everyday list calls from one set of fake records. Override any call afterwards. */
export function mockCrmData({
  customers = [],
  contacts = [],
  departments = [],
  programs = [],
  notes = [],
}: FakeCrmData) {
  vi.mocked(api.fetchCustomerPickerList).mockResolvedValue(customers)
  vi.mocked(api.fetchRetailers).mockResolvedValue(customers)
  vi.mocked(api.fetchCustomerBrands).mockResolvedValue(
    customers.map((c) => ({
      id: c.id,
      name: c.name,
      display_name: c.display_name ?? null,
      domain: c.domain,
      logo_url: c.logo_url ?? null,
    })),
  )
  const segments = {
    customer: contacts.filter((c) => idOf(c.retailer)),
    department: contacts.filter((c) => idOf(c.department)),
    triage: contacts.filter((c) => !idOf(c.retailer) && !idOf(c.department)),
  }
  vi.mocked(api.fetchContactSegment).mockImplementation(async (segment) => segments[segment])
  vi.mocked(api.fetchContactSegmentCounts).mockResolvedValue({
    customer: segments.customer.length,
    department: segments.department.length,
    triage: segments.triage.length,
    all: contacts.length,
  })
  vi.mocked(api.fetchAllContacts).mockResolvedValue(contacts)
  vi.mocked(api.fetchIngestedContacts).mockResolvedValue(contacts)
  vi.mocked(api.fetchContactsForCustomer).mockImplementation(async (id) =>
    contacts.filter((c) => idOf(c.retailer) === id),
  )
  vi.mocked(api.fetchContactsForDepartment).mockImplementation(async (id) =>
    contacts.filter((c) => idOf(c.department) === id),
  )
  vi.mocked(api.fetchDefunctContacts).mockResolvedValue({})
  vi.mocked(api.fetchDepartments).mockResolvedValue(departments)
  vi.mocked(api.fetchOpportunities).mockResolvedValue(programs)
  vi.mocked(api.fetchNotes).mockResolvedValue(notes)
  vi.mocked(api.fetchTasks).mockResolvedValue([])
}

/** Render a page, or any element that needs the cache, the router and messages. */
export function renderPage(page: ReactElement, { path = '/' }: { path?: string } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const view = render(page, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          {children}
          <Toaster />
        </MemoryRouter>
      </QueryClientProvider>
    ),
  })
  return { ...view, queryClient }
}

/**
 * Pin a fault that is recorded on an issue but not fixed yet. Only `check`
 * itself may fail, so a page that crashes still turns the test red (`it.fails`
 * would accept that). Once the fault is fixed this turns red: keep `check` as
 * an ordinary assertion and drop this wrapper.
 */
export function expectKnownFault(issue: string, check: () => void) {
  try {
    check()
  } catch {
    return
  }
  throw new Error(`The fault recorded on ${issue} is fixed: assert this directly, without expectKnownFault.`)
}

/** The table row holding this text, once it has loaded. */
export async function findRow(text: string): Promise<HTMLElement> {
  const row = (await screen.findByText(text)).closest('tr')
  if (!row) throw new Error(`"${text}" is not inside a table row`)
  return row
}
