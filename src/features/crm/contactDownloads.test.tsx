/**
 * @vitest-environment happy-dom
 *
 * Issue #120: a screen that needs a few contacts must not download all of them.
 * These tests run the real hooks and the real api layer over a fake contact
 * view, so they count the requests a browser would actually make.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CrmContact } from '@/features/crm/contact'
import type { CrmEmailMessage } from '@/lib/types'
import { itemAt } from '@/test/itemAt'

type Row = Record<string, unknown>
type ContactRequest = { view: string; eq: [string, unknown][]; from: number }

const CEILING = 1000
const CONTACT_VIEWS = ['crm_contact_list', 'crm_contact_segment_list']
const CUSTOMER = {
  id: 'cust-1', name: 'Acme', display_name: 'Acme', status: 'active', customer_status: 'ACTIVE_CUSTOMER',
}

let contacts: Row[] = []
let failContacts = false
let requests: ContactRequest[] = []

// PostgREST-shaped builder: applies eq and range, never returns more than the
// server's row ceiling, and records every read of a contact view.
function makeBuilder(view: string) {
  const eq: [string, unknown][] = []
  let from = 0
  let to = CEILING - 1
  const isContacts = CONTACT_VIEWS.includes(view)
  const builder: Row = {}
  for (const name of ['select', 'order', 'limit', 'in', 'is', 'or', 'ilike', 'neq', 'not']) builder[name] = () => builder
  builder.eq = (column: string, value: unknown) => { eq.push([column, value]); return builder }
  builder.range = (start: number, end: number) => { from = start; to = end; return builder }
  builder.then = (resolve: (r: { data: Row[] | null; error: unknown }) => unknown) => {
    if (isContacts) requests.push({ view, eq, from })
    if (isContacts && failContacts) return resolve({ data: null, error: new Error('lookup offline') })
    const source = isContacts ? contacts : view === 'crm_customer_picker_list' ? [CUSTOMER] : []
    const rows = source.filter((row) => eq.every(([column, value]) => row[column] === value))
    return resolve({ data: rows.slice(from, Math.min(to + 1, from + CEILING)), error: null })
  }
  return builder
}

vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: { roles: ['sales'] } }) }))
vi.mock('@/lib/supabase', () => ({
  supabase: {
    schema: () => ({
      from: (view: string) => makeBuilder(view),
      rpc: () => Promise.resolve({ data: [], error: null }),
    }),
  },
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
// Show which contact card the email drawer opened, nothing more.
vi.mock('@/features/crm/components/ContactDrawer', () => ({
  ContactDrawer: ({ row }: { row: CrmContact | null }) => (row ? <p>card: {row.name}</p> : null),
}))

const { EmailDrawer } = await import('./components/EmailDrawer')
const { CreateTaskDialog } = await import('./components/CreateTaskDialog')
const { MergeContactsDialog } = await import('./components/MergeContactsDialog')

function contact(id: string, over: Row = {}): Row {
  return { id, name: `Person ${id}`, email: `${id}@example.test`, company_id: null, department_id: null, ...over }
}

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30))

function openEmail(sender: string | null) {
  const row = {
    id: 'e1', subject: 'Samples', sender, recipients: null, received_at: null, routing_status: 'UNROUTED',
    routing_method: 'MANUAL', body_preview: null, retailer: null, department: null, opportunity: null,
  } as unknown as CrmEmailMessage
  render(<EmailDrawer row={row} onClose={vi.fn()} />, { wrapper: wrapper() })
}

const senderButton = () => screen.getByTitle("Right-click to open this sender's contact card")

beforeEach(() => {
  contacts = [contact('a'), contact('b')]
  failContacts = false
  requests = []
})
afterEach(cleanup)

describe('email drawer sender lookup', () => {
  it('finds the sender regardless of case', async () => {
    contacts = [contact('a', { name: 'The Buyer', email: 'buyer@example.com' }), contact('b')]
    openEmail('Name <Buyer@Example.com>')
    await waitFor(() => expect(requests).toHaveLength(1))
    await settle()
    fireEvent.click(senderButton())
    expect(screen.getByText('card: The Buyer')).toBeTruthy()
    // One request in total, for one address: never the whole list.
    expect(requests).toEqual([{ view: 'crm_contact_list', eq: [['email', 'buyer@example.com']], from: 0 }])
  })

  it.each([null, '', 'no address here', 'broken@', '@example.com'])(
    'makes no request without an address (%s)',
    async (sender) => {
      openEmail(sender)
      await settle()
      expect(requests).toEqual([])
      fireEvent.click(senderButton())
      expect(screen.queryByText(/^card:/)).toBeNull()
    },
  )

  it('special characters do not widen the lookup', async () => {
    contacts = [
      contact('a', { name: 'Exact', email: 'a_b%c@example.com' }),
      contact('b', { name: 'Lookalike', email: 'axbyyc@example.com' }),
    ]
    openEmail('"Last, First" <a_b%c@example.com>')
    await waitFor(() => expect(requests).toHaveLength(1))
    await settle()
    // Sent as a plain equality value, not a pattern or a filter string.
    expect(itemAt(requests, 0).eq).toEqual([['email', 'a_b%c@example.com']])
    fireEvent.click(senderButton())
    expect(screen.getByText('card: Exact')).toBeTruthy()
  })

  it('a failed sender lookup does not block the drawer', async () => {
    failContacts = true
    openEmail('a@example.test')
    await waitFor(() => expect(requests).toHaveLength(1))
    await settle()
    expect((screen.getByRole('button', { name: /apply routing/i }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.contextMenu(senderButton())
    // A failure must not read as "this person is not saved".
    expect(await screen.findByText('Could not look up this address')).toBeTruthy()
    expect(screen.queryByText('No contact saved for this address')).toBeNull()
  })
})

describe('shared contact picker list', () => {
  it('the shared picker reads every page', async () => {
    contacts = Array.from({ length: 2300 }, (_, i) => contact(`p${i}`))
    render(<CreateTaskDialog open onClose={vi.fn()} />, { wrapper: wrapper() })
    fireEvent.click(await screen.findByText('Select contact'))
    expect(requests.map((r) => r.from)).toEqual([0, 1000, 2000])
    // The very last contact can be found and chosen.
    fireEvent.change(screen.getByLabelText('Search…'), { target: { value: 'Person p2299' } })
    fireEvent.click(screen.getByText('Person p2299'))
    expect(screen.getByText('Person p2299')).toBeTruthy()
    expect(screen.queryByText('Select contact')).toBeNull()
  })

  it('pickers share one contact download', async () => {
    const Providers = wrapper()
    const keep = { id: 'a', name: 'Person a' } as unknown as CrmContact
    const view = render(<CreateTaskDialog open onClose={vi.fn()} />, { wrapper: Providers })
    await screen.findByText('Select contact')
    expect(requests).toHaveLength(1)
    view.rerender(<MergeContactsDialog keep={keep} onClose={vi.fn()} onMerged={vi.fn()} />)
    expect(await screen.findByText('Person b')).toBeTruthy()
    await settle()
    expect(requests).toHaveLength(1)
  })

  it('the merge list says when it is not showing everyone', async () => {
    contacts = Array.from({ length: 30 }, (_, i) => contact(`p${i}`))
    const keep = { id: 'p0', name: 'Person p0' } as unknown as CrmContact
    render(<MergeContactsDialog keep={keep} onClose={vi.fn()} onMerged={vi.fn()} />, { wrapper: wrapper() })
    expect(await screen.findByText('Showing 25 of 29 — refine your search')).toBeTruthy()
    // A contact past the limit is found by searching, and the notice goes away.
    fireEvent.change(screen.getByLabelText('Find the duplicate'), { target: { value: 'Person p29' } })
    expect(screen.getByText('Person p29')).toBeTruthy()
    expect(screen.queryByText(/refine your search/)).toBeNull()
  })

  it('a new task asks only for the chosen customer\'s contacts', async () => {
    contacts = [contact('a'), contact('b', { company_id: 'cust-1', company_name: 'Acme' })]
    render(<CreateTaskDialog open onClose={vi.fn()} />, { wrapper: wrapper() })
    await screen.findByText('Select contact')
    fireEvent.click(screen.getByText('Select customer'))
    fireEvent.click(await screen.findByText('Acme'))
    await waitFor(() => expect(requests).toHaveLength(2))
    expect(itemAt(requests, 1).eq).toEqual([['company_id', 'cust-1']])
    fireEvent.click(await screen.findByText('Select contact'))
    expect(screen.getByText('Person b')).toBeTruthy()
    expect(screen.queryByText('Person a')).toBeNull()
  })
})
