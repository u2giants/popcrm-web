import type { CrmContact } from '@/features/crm/contact'
import { afterEach, expect, it, vi } from 'vitest'
import { Workbook } from 'exceljs'
import { changes, exchange, template } from './buyerExcel'
import type { CrmDepartment, Retailer } from '@/lib/types'

const api = vi.hoisted(() => ({
  fetchAllContacts: vi.fn(),
  fetchContactById: vi.fn(),
  fetchDepartments: vi.fn(),
  updateContact: vi.fn(),
}))
vi.mock('./api', () => api)

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

it('round trips scoped dropdowns, validating pasted choices and stale or repeated contacts', async () => {
  const buyers = [{ id: '1', name: 'Jo', retailer: { id: 'a', customer_status: 'ACTIVE_CUSTOMER' } }, { id: '2', name: 'Sam', retailer: { id: 'b', customer_status: 'POTENTIAL_CUSTOMER' } }, { id: '3', name: 'Unlinked' }, { id: '4', retailer: { id: 'c', customer_status: 'OTHER' } }, { id: '5', retailer: { id: 'a' } }] as CrmContact[]
  const deps = [{ id: '3', name: 'Home', retailer: { id: 'a', name: 'Store' } }, { id: '4', name: 'Kids', retailer: 'b' }] as CrmDepartment[]
  const original = template(buyers, deps)
  await original.worksheets[0].protect('', { autoFilter: true })
  const book = new Workbook()
  await book.xlsx.load(await original.xlsx.writeBuffer())
  const sheet = book.worksheets[0]
  expect(sheet.rowCount).toBe(3)
  expect(sheet.getCell('E2').dataValidation.type).toBe('list')
  expect(changes(book,buyers,deps)).toEqual([])
  sheet.getCell('E2').value = 'Kids'
  expect(() => changes(book,buyers,deps)).toThrow('Row 2')
  sheet.getCell('E2').value = 'Home'
  sheet.getCell('E3').value = 'Kids'
  expect(changes(book,buyers,deps)).toHaveLength(2)
  expect(() => changes(book, [{ ...buyers[0], retailer: null }, buyers[1]], deps)).toThrow('ineligible')
  sheet.getCell('F2').value = '4'
  expect(() => changes(book,buyers,deps)).toThrow('ineligible')
  sheet.getCell('F2').value = '1'
  sheet.getCell('H2').value = 'old'
  expect(() => changes(book,buyers,deps)).toThrow('changed')
  sheet.getCell('H2').value = ''
  sheet.getCell('F3').value = '1'
  expect(() => changes(book,buyers,deps)).toThrow('duplicate')
})

function customer(id: string, name: string, status: string): Retailer {
  return { id, name, customer_status: status, domain: null, chain_type: null, routing_aliases: null }
}

async function prepareImport() {
  const contact: CrmContact = {
    id: 'buyer-one',
    name: 'Buyer One',
    first_name: null,
    last_name: null,
    email: null,
    phone: null,
    job_title: null,
    scope: null,
    department: null,
    retailer: customer('customer-one', 'Customer One', 'ACTIVE_CUSTOMER'),
  }
  const secondContact = {
    ...contact,
    id: 'buyer-two',
    name: 'Buyer Two',
    retailer: customer('customer-two', 'Customer Two', 'POTENTIAL_CUSTOMER'),
  }
  const firstDepartment: CrmDepartment = {
    id: 'department-one', name: 'Home', retailer: 'customer-one',
    active: true, category: null, division: null, primary_buyer: null,
  }
  const secondDepartment = { ...firstDepartment, id: 'department-two', name: 'Kids', retailer: 'customer-two' }
  const departments = [firstDepartment, secondDepartment]
  const current = new Map([[contact.id, contact], [secondContact.id, secondContact]])
  const book = template([...current.values()], departments)
  book.worksheets[0].getCell('E2').value = firstDepartment.name
  book.worksheets[0].getCell('E3').value = secondDepartment.name
  const file = new File([new Uint8Array(await book.xlsx.writeBuffer())], 'buyers.xlsx')
  api.fetchAllContacts.mockImplementation(async () => structuredClone([...current.values()]))
  api.fetchContactById.mockImplementation(async (id: string) => current.get(id) ?? null)
  api.fetchDepartments.mockResolvedValue(departments)
  api.updateContact.mockResolvedValue(undefined)
  vi.stubGlobal('window', { confirm: () => true })
  return { file, current, contact, secondContact, firstDepartment, secondDepartment }
}

it('imports assignments for unchanged active and potential customers', async () => {
  const { file, contact, secondContact, firstDepartment, secondDepartment } = await prepareImport()
  await expect(exchange(file)).resolves.toBe('2 department assignments saved.')
  expect(api.updateContact).toHaveBeenNthCalledWith(1, contact.id, {
    department: firstDepartment,
    retailer: firstDepartment.retailer,
  })
  expect(api.updateContact).toHaveBeenNthCalledWith(2, secondContact.id, {
    department: secondDepartment,
    retailer: secondDepartment.retailer,
  })
})

it.each([
  ['qualifying relationship is lost', { retailer: null }],
  ['qualifying company changes', { retailer: customer('new-customer', 'New Customer', 'POTENTIAL_CUSTOMER') }],
  ['department changes', { department: 'new-department' }],
] satisfies [string, Partial<CrmContact>][])('attempts no writes when the %s during confirmation', async (_case, change) => {
  const { file, current, contact } = await prepareImport()
  vi.stubGlobal('window', { confirm: () => {
    current.set(contact.id, { ...contact, ...change })
    return true
  } })
  await expect(exchange(file)).rejects.toThrow('0 saved. Buyer or department changed at row 2.')
  expect(api.updateContact).not.toHaveBeenCalled()
})

it('stops before writing a later row whose customer became ineligible', async () => {
  const { file, current, contact, secondContact, firstDepartment } = await prepareImport()
  api.updateContact.mockImplementationOnce(async () => {
    current.set(secondContact.id, {
      ...secondContact,
      retailer: customer('customer-two', 'Customer Two', 'OTHER'),
    })
  })
  await expect(exchange(file)).rejects.toThrow('1 saved. Buyer or department changed at row 3.')
  expect(api.updateContact).toHaveBeenCalledExactlyOnceWith(contact.id, {
    department: firstDepartment,
    retailer: firstDepartment.retailer,
  })
})
