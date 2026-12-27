import type { CrmContact } from '@/features/crm/contact'
import { afterEach, expect, it, vi } from 'vitest'
import { Workbook } from 'exceljs'
import { changes, exchange, template } from './buyerExcel'
import type { CrmDepartment, Retailer } from '@/lib/types'
import { itemAt } from '@/test/itemAt'

const api = vi.hoisted(() => ({
  fetchAllContacts: vi.fn(),
  fetchDepartments: vi.fn(),
  importBuyerDepartment: vi.fn(),
}))
vi.mock('./api', () => api)

afterEach(() => {
  vi.resetAllMocks()
})

it('round trips scoped dropdowns, validating pasted choices and stale or repeated contacts', async () => {
  const buyers = [{ id: '1', name: 'Jo', retailer: { id: 'a', customer_status: 'ACTIVE_CUSTOMER' } }, { id: '2', name: 'Sam', retailer: { id: 'b', customer_status: 'POTENTIAL_CUSTOMER' } }, { id: '3', name: 'Unlinked' }, { id: '4', retailer: { id: 'c', customer_status: 'OTHER' } }, { id: '5', retailer: { id: 'a' } }] as CrmContact[]
  const deps = [{ id: '3', name: 'Home', retailer: { id: 'a', name: 'Store' } }, { id: '4', name: 'Kids', retailer: 'b' }] as CrmDepartment[]
  const original = template(buyers, deps)
  await itemAt(original.worksheets, 0).protect('', { autoFilter: true })
  const book = new Workbook()
  await book.xlsx.load(await original.xlsx.writeBuffer())
  const sheet = itemAt(book.worksheets, 0)
  expect(sheet.rowCount).toBe(3)
  expect(sheet.getCell('E2').dataValidation.type).toBe('list')
  expect(changes(book,buyers,deps)).toEqual([])
  sheet.getCell('E2').value = 'Kids'
  expect(() => changes(book,buyers,deps)).toThrow('Row 2')
  sheet.getCell('E2').value = 'Home'
  sheet.getCell('E3').value = 'Kids'
  expect(changes(book,buyers,deps)).toHaveLength(2)
  expect(() => changes(book, [{ ...itemAt(buyers, 0), retailer: null }, itemAt(buyers, 1)], deps)).toThrow('ineligible')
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
  itemAt(book.worksheets, 0).getCell('E2').value = firstDepartment.name
  itemAt(book.worksheets, 0).getCell('E3').value = secondDepartment.name
  const file = new File([new Uint8Array(await book.xlsx.writeBuffer())], 'buyers.xlsx')
  api.fetchAllContacts.mockImplementation(async () => structuredClone([...current.values()]))
  api.fetchDepartments.mockResolvedValue(departments)
  api.importBuyerDepartment.mockResolvedValue(undefined)
  return { file, current, contact, secondContact, firstDepartment, secondDepartment }
}

it('imports assignments atomically for unchanged active and potential customers', async () => {
  const { file, contact, secondContact, firstDepartment, secondDepartment } = await prepareImport()
  await expect(exchange({ file, confirmChanges: async () => true })).resolves.toBe('2 department assignments saved.')
  expect(api.importBuyerDepartment).toHaveBeenNthCalledWith(1, contact.id, 'customer-one', firstDepartment.id, null)
  expect(api.importBuyerDepartment).toHaveBeenNthCalledWith(2, secondContact.id, 'customer-two', secondDepartment.id, null)
})

it.each([
  ['qualifying relationship is lost', '23514'],
  ['department belongs to another company', '23503'],
  ['department changed concurrently', 'PT409'],
  ['record was removed', 'P0002'],
] satisfies [string, string][])('stops with zero later writes when server rejects because %s', async (_case, code) => {
  const { file } = await prepareImport()
  api.importBuyerDepartment.mockRejectedValueOnce({ code, message: 'rejected' })
  await expect(exchange({ file, confirmChanges: async () => true })).rejects.toThrow('0 saved. Buyer or department changed at row 2. Export again.')
  expect(api.importBuyerDepartment).toHaveBeenCalledTimes(1)
})

it('stops before writing a later row whose customer became ineligible on the server', async () => {
  const { file, contact, firstDepartment } = await prepareImport()
  api.importBuyerDepartment
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce({ code: '23514', message: 'ineligible' })
  await expect(exchange({ file, confirmChanges: async () => true })).rejects.toThrow('1 saved. Buyer or department changed at row 3. Export again.')
  expect(api.importBuyerDepartment).toHaveBeenCalledTimes(2)
  expect(api.importBuyerDepartment).toHaveBeenNthCalledWith(1, contact.id, 'customer-one', firstDepartment.id, null)
})

it('surfaces generic server errors without claiming buyer changed', async () => {
  const { file } = await prepareImport()
  api.importBuyerDepartment.mockRejectedValueOnce(new Error('network down'))
  await expect(exchange({ file, confirmChanges: async () => true })).rejects.toThrow('0 saved. Stopped at row 2. Check assignments before retrying.')
  expect(api.importBuyerDepartment).toHaveBeenCalledTimes(1)
})

it('saves nothing when the changes are not confirmed', async () => {
  const { file } = await prepareImport()
  const confirmChanges = vi.fn(async () => false)
  await expect(exchange({ file, confirmChanges })).resolves.toBeUndefined()
  expect(confirmChanges).toHaveBeenCalledWith(2)
  expect(api.importBuyerDepartment).not.toHaveBeenCalled()
})

it('damaged workbook shows the friendly error', async () => {
  const confirmChanges = vi.fn(async () => true)
  // Not a zip at all, and a real template cut off halfway.
  const { file: whole } = await prepareImport()
  const files = [new File(['not a workbook'], 'buyers.xlsx'), new File([whole.slice(0, whole.size / 2)], 'buyers.xlsx')]
  for (const file of files) {
    await expect(exchange({ file, confirmChanges })).rejects.toThrow('Cannot read this file. Choose a saved .xlsx template.')
  }
  expect(confirmChanges).not.toHaveBeenCalled()
  expect(api.importBuyerDepartment).not.toHaveBeenCalled()
})

it('oversize workbook refused', async () => {
  const file = new File([new Uint8Array(15000001)], 'buyers.xlsx')
  const read = vi.spyOn(file, 'arrayBuffer')
  const confirmChanges = vi.fn(async () => true)
  await expect(exchange({ file, confirmChanges })).rejects.toThrow('Choose a template under 15 MB.')
  expect(read).not.toHaveBeenCalled()
  expect(api.importBuyerDepartment).not.toHaveBeenCalled()
})
