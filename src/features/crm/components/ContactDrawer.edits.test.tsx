import type { CrmContact } from '@/lib/types'
/**
 * @vitest-environment happy-dom
 *
 * Issue #39 from the drawer side: a null email/phone/job_title is the explicit
 * "clear this field" instruction, so ContactDrawer must send it only for
 * fields that actually changed — not re-send nulls for fields that were
 * already empty, and not swallow a real clear.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { itemAt } from '@/test/itemAt'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))

type UpdateContact = ReturnType<typeof import('@/features/crm/queries').useUpdateContactMutation>['mutateAsync']
const updateContact = vi.fn<UpdateContact>()

vi.mock('@/features/crm/queries', () => ({
  listData: <T,>(data: T[] | undefined): T[] => data ?? [],
  useEmailsForQuery: vi.fn(() => ({ rows: [], total: 0, isLoading: false, isError: false, refetch: vi.fn() })),
  useMeetingsQuery: vi.fn(() => ({ data: [] })),
  useDepartmentsQuery: vi.fn(() => ({ data: [] })),
  useCustomerPickerQuery: vi.fn(() => ({ data: [] })),
  useAllContactsQuery: vi.fn(() => ({ data: [] })),
  useMergeContactsMutation: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useDefunctContactsQuery: vi.fn(() => ({ data: {} })),
  useUpdateContactMutation: vi.fn(() => ({ mutateAsync: updateContact, isPending: false })),
  useSetContactDefunctMutation: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useArchiveContactMutation: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
}))
vi.mock('@/auth/auth', () => ({ useAuth: vi.fn(() => ({ user: { roles: ['administrator'] } })) }))

const { ContactDrawer } = await import('./ContactDrawer')

afterEach(() => {
  cleanup()
  updateContact.mockClear()
})

const contact = {
  id: 'b1',
  name: 'Holly Price',
  email: 'holly@acme.example',
  phone: '555-0100',
  job_title: 'Buyer',
} as unknown as CrmContact

function startEdit() {
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
}

async function saveEdits() {
  fireEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(updateContact).toHaveBeenCalledTimes(1))
}

describe('ContactDrawer text edits (#39)', () => {
  it('sends only the changed fields, leaving untouched ones out of the patch', async () => {
    updateContact.mockResolvedValueOnce(undefined)
    render(<ContactDrawer row={contact} onClose={vi.fn()} />)

    startEdit()
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Holly P. Price' } })
    await saveEdits()

    const { values } = itemAt(updateContact.mock.calls, 0)[0]
    expect(values.name).toBe('Holly P. Price')
    expect('email' in values).toBe(false)
    expect('phone' in values).toBe(false)
    expect('job_title' in values).toBe(false)
  })

  it('sends an explicit null when a stored phone is cleared', async () => {
    updateContact.mockResolvedValueOnce(undefined)
    render(<ContactDrawer row={contact} onClose={vi.fn()} />)

    startEdit()
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '' } })
    await saveEdits()

    const { values } = itemAt(updateContact.mock.calls, 0)[0]
    expect(values.phone).toBeNull()
    expect('email' in values).toBe(false)
    expect('job_title' in values).toBe(false)
  })

  it('does not ask to clear a field that was already empty', async () => {
    updateContact.mockResolvedValueOnce(undefined)
    render(<ContactDrawer row={{ ...contact, phone: '', job_title: '' }} onClose={vi.fn()} />)

    startEdit()
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'holly.p@acme.example' } })
    await saveEdits()

    const { values } = itemAt(updateContact.mock.calls, 0)[0]
    expect(values.email).toBe('holly.p@acme.example')
    expect('phone' in values).toBe(false)
    expect('job_title' in values).toBe(false)
  })
})

describe('ContactDrawer shows the latest saved contact (#116)', () => {
  const other = { ...contact, id: 'b2', name: 'Lee Park', email: 'lee@globex.example', phone: '555-0200' }

  async function savePhone(phone: string) {
    updateContact.mockResolvedValueOnce(undefined)
    startEdit()
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: phone } })
    await saveEdits()
    await waitFor(() => expect(screen.getByText(phone)).toBeTruthy())
  }

  it("opening another contact shows none of the previous contact's edits", async () => {
    const { rerender } = render(<ContactDrawer row={contact} onClose={vi.fn()} />)
    // The row it was opened with is still the old one, so this is the saved edit.
    await savePhone('555-0199')

    rerender(<ContactDrawer row={other} onClose={vi.fn()} />)
    expect(screen.getByRole('dialog', { name: 'Lee Park' })).toBeTruthy()
    expect(screen.getByText('555-0200')).toBeTruthy()
    expect(screen.queryByText('555-0199')).toBeNull()

    // Back on the first contact, its own row decides again.
    rerender(<ContactDrawer row={{ ...contact, phone: '555-0111' }} onClose={vi.fn()} />)
    expect(screen.getByText('555-0111')).toBeTruthy()
    expect(screen.queryByText('555-0199')).toBeNull()
  })

  it('shows a newer change made elsewhere over an earlier edit made here', async () => {
    const { rerender } = render(<ContactDrawer row={contact} onClose={vi.fn()} />)
    await savePhone('555-0199')

    // Closed and reopened before the list caught up: still the saved edit.
    rerender(<ContactDrawer row={null} onClose={vi.fn()} />)
    rerender(<ContactDrawer row={{ ...contact }} onClose={vi.fn()} />)
    expect(screen.getByText('555-0199')).toBeTruthy()

    rerender(<ContactDrawer row={{ ...contact, phone: '555-0111' }} onClose={vi.fn()} />)
    expect(screen.getByText('555-0111')).toBeTruthy()
  })
})

describe('ContactDrawer customer list while editing (#186)', () => {
  const customer = { id: 'r1', name: 'Acme', status: 'active' }

  function openCustomerList(row: CrmContact, shown: string) {
    render(<ContactDrawer row={row} onClose={vi.fn()} />)
    startEdit()
    const trigger = screen.getByText('Customer').parentElement!.querySelector('button')!
    expect(trigger.textContent).toBe(shown)
    fireEvent.click(trigger)
    return trigger
  }

  // The box itself also reads "Unassigned" when there is no customer.
  const unassignedRows = (trigger: HTMLElement) =>
    screen.getAllByRole('button', { name: 'Unassigned' }).filter((button) => button !== trigger)

  it('shows Unassigned as the value, and lists it once, for a contact with no customer', () => {
    const trigger = openCustomerList(contact, 'Unassigned')
    expect(unassignedRows(trigger)).toHaveLength(1)
  })

  it('lists Unassigned once for a contact with a customer, and choosing it clears the customer', () => {
    const trigger = openCustomerList({ ...contact, retailer: customer } as unknown as CrmContact, 'Acme')
    const rows = unassignedRows(trigger)
    expect(rows).toHaveLength(1)
    fireEvent.click(itemAt(rows, 0))
    expect(trigger.textContent).toBe('Unassigned')
  })
})

describe('ContactDrawer department scroll (#59)', () => {
  const scrollIntoView = vi.fn()
  Element.prototype.scrollIntoView = scrollIntoView

  afterEach(() => {
    scrollIntoView.mockClear()
  })

  it('scrolls the department row once per contact, not on every keystroke', () => {
    const { rerender } = render(<ContactDrawer row={contact} onClose={vi.fn()} focusDepartment />)
    expect(scrollIntoView).toHaveBeenCalledTimes(1)

    // Typing re-renders the form; the old inline ref scrolled on every one of
    // those renders and yanked the form around.
    startEdit()
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Holly P. Price' } })
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'holly.p@acme.example' } })
    expect(scrollIntoView).toHaveBeenCalledTimes(1)

    // A different contact is a new scroll target.
    rerender(<ContactDrawer row={{ ...contact, id: 'b2' } as unknown as CrmContact} onClose={vi.fn()} focusDepartment />)
    expect(scrollIntoView).toHaveBeenCalledTimes(2)
  })
})
