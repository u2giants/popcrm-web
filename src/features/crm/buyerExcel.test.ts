import { expect, it } from 'vitest'
import { Workbook } from 'exceljs'
import { changes, template } from './buyerExcel'
import type { Buyer, CrmDepartment } from '@/lib/types'

it('round trips scoped dropdowns, validating pasted choices and stale or repeated contacts', async () => {
  const buyers = [{ id: '1', name: 'Jo', retailer: 'a' }, { id: '2', name: 'Sam' }] as Buyer[]
  const deps = [{ id: '3', name: 'Home', retailer: { id: 'a', name: 'Store' } }, { id: '4', name: 'Kids', retailer: 'b' }] as CrmDepartment[]
  const original = template(buyers, deps)
  await original.worksheets[0].protect('', { autoFilter: true })
  const book = new Workbook()
  await book.xlsx.load(await original.xlsx.writeBuffer())
  const sheet = book.worksheets[0]
  expect(sheet.getCell('E2').dataValidation.type).toBe('list')
  expect(changes(book,buyers,deps)).toEqual([])
  sheet.getCell('E2').value = 'Kids'
  expect(() => changes(book,buyers,deps)).toThrow('Row 2')
  sheet.getCell('E2').value = 'Home'
  sheet.getCell('E3').value = 'Store — Home'
  expect(changes(book,buyers,deps)).toHaveLength(2)
  sheet.getCell('H2').value = 'old'
  expect(() => changes(book,buyers,deps)).toThrow('changed')
  sheet.getCell('H2').value = ''
  sheet.getCell('F3').value = '1'
  expect(() => changes(book,buyers,deps)).toThrow('duplicate')
})
