/**
 * @vitest-environment happy-dom
 *
 * Company rules library, Customers, contacts and organizations → Who may add and
 * change customers and contacts in CRM: administrators, sales and sales
 * assistants. Everyone else sees the same records without the edit controls.
 */
import { fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '@/features/crm/api'
import { BuyerExcelActions } from '@/features/crm/components/BuyerExcelActions'
import { ContactDrawer } from '@/features/crm/components/ContactDrawer'
import { CustomerDrawer } from '@/features/crm/components/CustomerDrawer'
import { DomainRoutingPanel } from '@/features/crm/components/DomainRoutingPanel'
import { DepartmentDrawer } from '@/features/crm/components/DepartmentDrawer'
import { OpportunityModal } from '@/features/crm/components/OpportunityModal'
import { canArchiveContacts, canEditCustomers, canEditDepartmentsAndPrograms } from '@/features/crm/customerEditRights'
import { ContactsPage } from '@/features/crm/pages/ContactsPage'
import { CustomersPage } from '@/features/crm/pages/CustomersPage'
import { DepartmentsPage } from '@/features/crm/pages/DepartmentsPage'
import { PipelinePage } from '@/features/crm/pages/PipelinePage'
import { ProgramsPage } from '@/features/crm/pages/ProgramsPage'
import { TriagePage } from '@/features/crm/pages/TriagePage'
import type { CrmIngestedDomain } from '@/lib/types'
import { fakeContact, fakeCustomer, fakeDepartment, fakeProgram, findRow, mockCrmData, renderPage } from '@/test/renderPage'

const auth = vi.hoisted(() => ({ roles: [] as string[] }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/features/crm/api')
vi.mock('@/auth/auth', () => ({ useAuth: () => ({ user: { roles: auth.roles } }) }))

const EDITORS = [['administrator'], ['sales'], ['sales_assistant'], ['viewer', 'sales_assistant']]
const READERS = [['viewer'], ['licensing'], []]
const everyone = [
  ...EDITORS.map((roles) => ({ roles, edits: true })),
  ...READERS.map((roles) => ({ roles, edits: false })),
]

const prospect = fakeCustomer({
  id: 'c1',
  name: 'Harbor Goods',
  status: 'potential',
  customer_status: 'POTENTIAL_CUSTOMER',
  domain: 'harbor.example',
  routing_aliases: 'harbor-two.example',
})
const bedding = fakeDepartment({ id: 'd1', name: 'Bedding', customer: prospect })
const dana = fakeContact({ id: 'k1', name: 'Dana Reed', job_title: 'BUYER', customer: prospect, department: bedding })
const ana = fakeContact({ id: 'k2', name: 'Ana Cole', customer: prospect })
const newDomain: CrmIngestedDomain = {
  id: 'dom1',
  domain: 'newshop.example',
  display_name: null,
  status: 'POTENTIAL_CUSTOMER',
  email_count: 1,
  first_seen_at: null,
  last_seen_at: null,
  last_sender: null,
  sample_subject: null,
  updated_at: null,
  customer_id: null,
  customer_name: null,
}

const buttons = (name: string | RegExp) => screen.queryAllByRole('button', { name }).length

beforeEach(() => {
  mockCrmData({ customers: [prospect], contacts: [dana, ana], departments: [bedding] })
  vi.mocked(api.fetchCustomerSegment).mockResolvedValue([prospect])
  vi.mocked(api.fetchIngestedDomains).mockResolvedValue([newDomain])
  vi.mocked(api.fetchCustomerIngestedDomains).mockResolvedValue([])
  vi.mocked(api.fetchMeetingNotes).mockResolvedValue([])
  vi.mocked(api.fetchEmailsFor).mockResolvedValue({ rows: [], total: 0 })
  vi.mocked(api.fetchCustomerCounts).mockResolvedValue(new Map())
})

describe('canEditCustomers', () => {
  it.each(everyone)('$roles → $edits', ({ roles, edits }) => {
    expect(canEditCustomers({ roles })).toBe(edits)
  })
  it('is false with nobody signed in', () => {
    expect(canEditCustomers(null)).toBe(false)
    expect(canEditCustomers({})).toBe(false)
  })
})

describe('canArchiveContacts', () => {
  it.each([
    { roles: ['administrator'], archives: true },
    { roles: ['sales'], archives: true },
    { roles: ['sales_assistant'], archives: false },
    { roles: ['viewer', 'sales_assistant'], archives: false },
    { roles: ['viewer'], archives: false },
    { roles: ['licensing'], archives: false },
    { roles: [], archives: false },
  ])('$roles → $archives', ({ roles, archives }) => {
    expect(canArchiveContacts({ roles })).toBe(archives)
  })
  it('is false with nobody signed in', () => {
    expect(canArchiveContacts(null)).toBe(false)
    expect(canArchiveContacts({})).toBe(false)
  })
})

describe.each(everyone)('screens for $roles (edits: $edits)', ({ roles, edits }) => {
  beforeEach(() => {
    auth.roles = roles
  })
  const shown = edits ? 1 : 0

  it('customer panel', async () => {
    renderPage(<CustomerDrawer row={prospect} onClose={() => {}} />)
    // Everyone still reads the record.
    expect((await screen.findAllByText('Harbor Goods')).length).toBeGreaterThan(0)
    expect(screen.getAllByText('harbor.example').length).toBeGreaterThan(0)
    expect(screen.getByText('harbor-two.example')).toBeTruthy()
    expect(screen.getByText('On')).toBeTruthy()

    expect(buttons('Rename')).toBe(shown)
    expect(buttons('Edit')).toBe(shown)
    expect(buttons('Switch off')).toBe(shown)
    expect(buttons('Remove routing alias harbor-two.example')).toBe(shown)
    expect(screen.queryAllByRole('textbox', { name: 'Add routing alias' })).toHaveLength(shown)
    expect(buttons('Upload logo')).toBe(shown)
    expect(buttons('Use an image URL')).toBe(shown)
  })

  it('contact panel', async () => {
    renderPage(<ContactDrawer row={dana} onClose={() => {}} />)
    expect((await screen.findAllByRole('heading', { name: 'Dana Reed' })).length).toBeGreaterThan(0)
    expect(screen.getAllByText('BUYER').length).toBeGreaterThan(0)
    const department = await screen.findByRole<HTMLButtonElement>('button', { name: 'Bedding' })
    expect(department.disabled).toBe(!edits)
    expect(screen.getByRole<HTMLSelectElement>('combobox').disabled).toBe(!edits)
    expect(buttons('Edit')).toBe(shown)
    expect(buttons('Merge')).toBe(shown)
    expect(buttons('Mark defunct')).toBe(shown)
    expect(buttons('Delete')).toBe(canArchiveContacts({ roles }) ? 1 : 0)
  })

  it('contacts list', async () => {
    renderPage(<ContactsPage />)
    const row = await findRow('Dana Reed')
    expect(buttons('Add contact')).toBe(shown)
    expect(buttons('Import buyer Excel')).toBe(shown)
    expect(buttons('Export buyers')).toBe(1)
    expect(within(row).queryAllByRole('checkbox')).toHaveLength(shown)
    // The value stays readable; only editors get a list of titles to pick from.
    const inputs = screen.queryAllByRole('textbox').length
    fireEvent.click(within(row).getByText('BUYER'))
    expect(screen.queryAllByRole('textbox').length > inputs).toBe(edits)
  })

  it('customers list', async () => {
    renderPage(<CustomersPage />)
    const row = await findRow('Harbor Goods')
    fireEvent.click(within(row).getByText('Potential Customer'))
    expect(buttons('Active Customer')).toBe(shown)
  })

  it('domain routing', async () => {
    renderPage(<DomainRoutingPanel query="" />)
    const row = await findRow('newshop.example')
    expect(within(row).queryAllByRole('checkbox')).toHaveLength(shown)
    fireEvent.click(within(row).getByText('Not routed'))
    expect(buttons('+ Create new customer…')).toBe(shown)
  })

  it('quick triage', async () => {
    renderPage(<TriagePage />)
    expect(await screen.findByRole('heading', { name: 'Ana Cole' })).toBeTruthy()
    expect(buttons('Skip')).toBe(1)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Choose department' }).disabled).toBe(!edits)
    expect(buttons('Assign department')).toBe(shown)
    expect(buttons('Create department')).toBe(shown)
  })

  it('buyer Excel buttons', () => {
    const { container } = renderPage(<BuyerExcelActions />)
    expect(buttons('Export buyers')).toBe(1)
    expect(container.querySelectorAll('input[type=file]')).toHaveLength(shown)
  })
})

// Same section: departments and programs. Licensing may change these, not customers.
describe.each([
  ...[...EDITORS, ['licensing']].map((roles) => ({ roles, edits: true })),
  ...[['viewer'], []].map((roles) => ({ roles, edits: false })),
])('departments and programs for $roles (edits: $edits)', ({ roles, edits }) => {
  const program = fakeProgram({ id: 'o1', name: 'Spring Frames', customer: prospect })
  const shown = edits ? 1 : 0
  beforeEach(() => {
    auth.roles = roles
    mockCrmData({ customers: [prospect], contacts: [dana], departments: [bedding], programs: [program] })
  })

  it('rule', () => {
    expect(canEditDepartmentsAndPrograms({ roles })).toBe(edits)
  })

  it('departments list', async () => {
    const { container } = renderPage(<DepartmentsPage />)
    const row = await findRow('Bedding')
    expect(buttons('Import CSV')).toBe(shown)
    expect(container.querySelectorAll('input[type=file]')).toHaveLength(shown)
    expect(within(row).queryAllByRole('checkbox')).toHaveLength(shown)
  })

  it('department panel', async () => {
    renderPage(<DepartmentDrawer row={bedding} departments={[bedding]} onClose={() => {}} />)
    expect((await screen.findAllByRole('heading', { name: 'Bedding' })).length).toBeGreaterThan(0)
    expect(buttons('Rename department')).toBe(shown)
    for (const name of ['Select contact', 'Select category', 'Select division']) {
      expect(screen.getByRole<HTMLButtonElement>('button', { name }).disabled).toBe(!edits)
    }
  })

  it.each([['programs list', ProgramsPage], ['pipeline', PipelinePage]] as const)('%s', async (_name, Page) => {
    renderPage(<Page />)
    expect((await screen.findAllByText('Spring Frames')).length).toBeGreaterThan(0)
    expect(buttons('New program')).toBe(shown)
  })

  it('program window', async () => {
    renderPage(<OpportunityModal row={program} onClose={() => {}} />)
    expect(await screen.findByRole('heading', { name: 'Spring Frames' })).toBeTruthy()
    expect(buttons('Delete')).toBe(shown)
    expect(screen.queryAllByRole('heading', { name: 'Move stage' })).toHaveLength(shown)
    expect(buttons('Copy link')).toBe(1)
  })
})
