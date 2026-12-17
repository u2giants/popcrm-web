import type { CrmContact } from '@/features/crm/contact'
import { expect, it } from 'vitest'
import { Workbook } from 'exceljs'
import { changes, template } from './buyerExcel'
import type { CrmDepartment } from '@/lib/types'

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
