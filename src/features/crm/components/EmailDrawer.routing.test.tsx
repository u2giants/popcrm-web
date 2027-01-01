/**
 * @vitest-environment happy-dom
 *
 * Issue #50: an email linked to a program that has since been archived must
 * keep that link. The archived program stays visible as the selected option
 * (labelled as archived), changing just the status sends only the status, and a
 * save with nothing changed sends no update at all.
 *
 * Issue #100: any change of customer, department or program saves all three
 * levels, the status that matches them, and MANUAL, so the six-hourly job
 * leaves the person's choice alone.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CrmDepartment, CrmEmailMessage, CrmOpportunity, Customer } from '@/lib/types'
import { itemAt } from '@/test/itemAt'

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: { roles: ['sales'] } }) }))
// The stacked contact card is not under test here.
vi.mock('@/features/crm/components/ContactDrawer', () => ({ ContactDrawer: () => null }))

// Per-test feeds and mutation, read by the mocked query hooks below.
const state = vi.hoisted(() => ({
  customers: [] as Customer[],
  departments: [] as CrmDepartment[],
  opportunities: [] as CrmOpportunity[], // excludes archived programs, like the feed
  updateEmail: vi.fn(),
}))

vi.mock('@/features/crm/queries', () => ({
  listData: (data: unknown) => data ?? [],
  useDepartmentsQuery: () => ({ data: state.departments }),
  useCustomerPickerQuery: () => ({ data: state.customers }),
  useContactsByEmailQuery: () => ({ data: [] }),
  useOpportunitiesQuery: () => ({ data: state.opportunities }),
  useUpdateEmailMutation: () => ({ mutateAsync: state.updateEmail }),
  useCreateIgnoreRuleMutation: () => ({ mutateAsync: vi.fn() }),
}))

const { EmailDrawer } = await import('./EmailDrawer')

const acme: Customer = {
  id: 'c1',
  name: 'Acme',
  display_name: 'Acme',
  status: 'active',
  domain: 'acme.example',
  logo_url: null,
  customer_status: 'ACTIVE_CUSTOMER',
  chain_type: null,
  routing_aliases: null,
}

// The email's program was archived after being linked: the relation is still
// on the row, but the picker feed no longer lists it.
const emailWithArchivedProgram: CrmEmailMessage = {
  id: 'e1',
  subject: 'Re: Spring PO',
  sender: 'contact@acme.example',
  recipients: null,
  received_at: null,
  routing_status: 'ROUTED',
  routing_method: 'MANUAL',
  body_preview: null,
  retailer: { ...acme },
  department: { id: 'd1', name: 'Buying', category: null, division: null, active: true, retailer: { ...acme }, primary_contact: null },
  opportunity: {
    id: 'opp-old',
    name: 'Old Program',
    amount: null,
    close_date: null,
    stage: null,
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
  },
}

const liveProgram: CrmOpportunity = {
  ...emailWithArchivedProgram.opportunity as CrmOpportunity,
  id: 'opp-live',
  name: 'Live Program',
  retailer: { ...acme },
  department: emailWithArchivedProgram.department,
}

const bolt: Customer = { ...acme, id: 'c2', name: 'Bolt', display_name: 'Bolt', domain: 'bolt.example' }
const buying = emailWithArchivedProgram.department as CrmDepartment
const boltHome: CrmDepartment = { ...buying, id: 'd2', name: 'Bolt Home', retailer: { ...bolt } }
const boltProgram: CrmOpportunity = { ...liveProgram, id: 'opp-bolt', name: 'Bolt Program', retailer: { ...bolt }, department: boltHome }
// A program can belong to a customer without having a department.
const looseProgram: CrmOpportunity = { ...liveProgram, id: 'opp-loose', name: 'Loose Program', department: null }

// Filed by the automatic job, so the next run may still move it.
const ruleMatched: CrmEmailMessage = { ...emailWithArchivedProgram, routing_method: 'EMAIL_DOMAIN' }

function renderDrawer(row: CrmEmailMessage = emailWithArchivedProgram) {
  const onClose = vi.fn()
  render(<EmailDrawer row={row} onClose={onClose} />)
  return onClose
}

// Radix Select opens on a plain click in a non-mouse environment (its
// pointer-type ref defaults to "touch"). The trigger's accessible name
// computes empty, so Status is picked as the first select.
function pickStatus(option: string) {
  fireEvent.click(itemAt(screen.getAllByRole('combobox'), 0))
  fireEvent.click(screen.getByRole('option', { name: option }))
}

// Open a relation box by its current text, then pick one of its choices.
function pick(shown: string, option: string) {
  fireEvent.click(screen.getByText(shown, { selector: 'button > span' }))
  fireEvent.click(screen.getByText(option, { selector: 'button > span:nth-of-type(1)' }))
}

function feedTwoCustomers() {
  state.customers = [acme, bolt]
  state.departments = [buying, boltHome]
  state.opportunities = [liveProgram, boltProgram, looseProgram]
}

async function savedValues() {
  await waitFor(() => expect(state.updateEmail).toHaveBeenCalledTimes(1))
  return (itemAt(state.updateEmail.mock.calls, 0)[0] as { values: Partial<CrmEmailMessage> }).values
}

function apply() {
  fireEvent.click(screen.getByRole('button', { name: /apply routing/i }))
}

describe('Email drawer routing save (issue #50)', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    state.customers = []
    state.departments = []
    state.opportunities = []
  })

  it('keeps the archived program linked when only the status changes', async () => {
    state.customers = [acme]
    state.departments = [emailWithArchivedProgram.department as CrmDepartment]
    state.opportunities = [liveProgram]
    const onClose = renderDrawer()

    // The row's own archived program stays the selected option, labelled.
    expect(screen.getByText('Old Program (archived)')).toBeTruthy()

    pickStatus('Skipped')
    apply()

    await waitFor(() => expect(state.updateEmail).toHaveBeenCalledTimes(1))
    const { values } = itemAt(state.updateEmail.mock.calls, 0)[0] as { id: string; values: Partial<CrmEmailMessage> }
    expect(values).toEqual({ routing_status: 'SKIPPED' })
    expect('opportunity' in values).toBe(false)
    expect('department' in values).toBe(false)
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('changes the program and keeps the untouched levels linked', async () => {
    state.customers = [acme]
    state.departments = [emailWithArchivedProgram.department as CrmDepartment]
    state.opportunities = [liveProgram]
    renderDrawer()

    fireEvent.click(screen.getByText('Old Program (archived)'))
    fireEvent.click(screen.getByText('Live Program'))
    apply()

    await waitFor(() => expect(state.updateEmail).toHaveBeenCalledTimes(1))
    const { values } = itemAt(state.updateEmail.mock.calls, 0)[0] as { id: string; values: Partial<CrmEmailMessage> }
    expect(values.opportunity).toMatchObject({ id: 'opp-live' })
    expect(values.retailer).toMatchObject({ id: 'c1' })
    expect(values.department).toMatchObject({ id: 'd1' })
    expect(values).toMatchObject({ routing_status: 'ROUTED', routing_method: 'MANUAL' })
  })

  it('sends nothing when nothing changed', async () => {
    state.customers = [acme]
    state.departments = [emailWithArchivedProgram.department as CrmDepartment]
    state.opportunities = [liveProgram]
    const onClose = renderDrawer()

    apply()

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(state.updateEmail).not.toHaveBeenCalled()
  })
})

describe('Email drawer saves a person’s choice as final (issue #100)', () => {
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('marks a customer change as manual', async () => {
    feedTwoCustomers()
    renderDrawer(ruleMatched)
    expect(screen.getByText('Email Domain')).toBeTruthy()

    pick('Acme', 'Bolt')
    expect(screen.getByText('Manual')).toBeTruthy()
    apply()

    const values = await savedValues()
    expect(values.routing_method).toBe('MANUAL')
    expect(values.retailer).toMatchObject({ id: 'c2', name: 'Bolt' })
  })

  it('clears the program when the customer changes', async () => {
    feedTwoCustomers()
    renderDrawer(ruleMatched)

    pick('Acme', 'Bolt')
    expect(screen.queryByText('Old Program (archived)')).toBeNull()
    apply()

    expect(await savedValues()).toMatchObject({ department: null, opportunity: null, routing_status: 'COMPANY_ONLY' })
  })

  it('derives the status from the chosen levels', async () => {
    feedTwoCustomers()
    renderDrawer({ ...ruleMatched, routing_status: 'SKIPPED' })

    pick('Acme', 'Bolt')
    pick('Select department', 'Bolt Home')
    apply()

    const values = await savedValues()
    expect(values).toMatchObject({ opportunity: null, routing_status: 'COMPANY_DEPT', routing_method: 'MANUAL' })
    expect(values.department).toMatchObject({ id: 'd2' })
  })

  it('offers the department’s programs and the customer’s programs without one', () => {
    feedTwoCustomers()
    renderDrawer()

    fireEvent.click(screen.getByText('Old Program (archived)'))
    expect(screen.getByText('Live Program')).toBeTruthy()
    expect(screen.getByText('Loose Program')).toBeTruthy()
    expect(screen.queryByText('Bolt Program')).toBeNull()
  })

  it('keeps a current program visible, and not called archived, when another department owns it', () => {
    feedTwoCustomers()
    renderDrawer({ ...emailWithArchivedProgram, opportunity: boltProgram })
    expect(screen.getByText('Bolt Program')).toBeTruthy()
  })

  it('fills in the customer when a department is picked first', async () => {
    feedTwoCustomers()
    renderDrawer({ ...ruleMatched, retailer: null, department: null, opportunity: null, routing_status: 'UNROUTED' })

    pick('Select department', 'Bolt Home')
    apply()

    const values = await savedValues()
    expect(values.retailer).toMatchObject({ id: 'c2' })
    expect(values).toMatchObject({ routing_status: 'COMPANY_DEPT', routing_method: 'MANUAL' })
  })

  it('does not mistake a background change for the person’s edit', async () => {
    feedTwoCustomers()
    const onClose = vi.fn()
    const row: CrmEmailMessage = { ...ruleMatched, department: null, opportunity: null, routing_status: 'COMPANY_ONLY' }
    const { rerender } = render(<EmailDrawer row={row} onClose={onClose} />)
    rerender(<EmailDrawer row={{ ...row, department: buying, routing_status: 'COMPANY_DEPT' }} onClose={onClose} />)
    apply()

    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(state.updateEmail).not.toHaveBeenCalled()
  })
})
