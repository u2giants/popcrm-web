import type { CrmContact } from '@/features/crm/contact'
import { isBuyer } from './buyerEligibility'
import { Workbook } from 'exceljs'
import type { CrmDepartment } from '@/lib/types'
import { idOf, relatedName } from './format'

const headers = ['Customer', 'Buyer', 'Email', 'Current department', 'Choose department', 'Contact ID', 'Customer ID', 'Previous ID']

function catalog(departments: CrmDepartment[]) {
  const groups = new Map<string, Map<string, CrmDepartment>>()
  const valid = departments.filter(d => d.active !== false && d.name && idOf(d.retailer))
  for (const d of valid) {
    const key = idOf(d.retailer)
    const choices = groups.get(key) ?? new Map<string, CrmDepartment>()
    const label = d.name
    let value = label
    if (choices.has(value)) value += ' (' + d.id + ')'
    choices.set(value, d)
    groups.set(key, choices)
  }
  return groups
}

function identity(b: CrmContact) {
  return [relatedName(b.retailer), b.name || '', b.email || '', relatedName(b.department)]
}

export function template(contacts: CrmContact[], departments: CrmDepartment[]) {
  const book = new Workbook()
  const sheet = book.addWorksheet('Buyers', { views: [{ state: 'frozen', ySplit: 1 }] })
  const lists = book.addWorksheet('Choices', { state: 'hidden' })
  const ranges = new Map<string, string>()
  const buyers = contacts.filter(isBuyer)
  const companies = new Set(buyers.map(b => idOf(b.retailer)))
  for (const [key, options] of catalog(departments)) {
    if (!companies.has(key)) continue
    const start = lists.rowCount + 1
    for (const label of options.keys()) lists.addRow([label])
    const name = 'Departments_' + ranges.size
    book.definedNames.add('Choices!$A$' + start + ':$A$' + lists.rowCount, name)
    ranges.set(key, name)
  }
  sheet.addRow(headers)
  sheet.getRow(1).height = 24
  sheet.getRow(1).eachCell(cell => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF16405B' } }
  })
  sheet.columns.forEach((col, i) => {
    col.width = [30, 30, 42, 32, 50][i] ?? 16
    col.hidden = i >= 5
  })
  for (const b of buyers) {
    const company = idOf(b.retailer)
    const range = ranges.get(company)
    const row = sheet.addRow([...identity(b), range ? '' : 'No available departments', b.id, company, idOf(b.department)])
    if (!range) continue
    const cell = row.getCell(5)
    cell.protection = { locked: false }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0F2FE' } }
    cell.dataValidation = {
      type: 'list', formulae: [range], allowBlank: true, showErrorMessage: true,
      errorStyle: 'stop', error: 'Choose a department from the list.',
      showInputMessage: true, prompt: 'Leave blank to keep the current assignment.',
    }
  }
  sheet.autoFilter = 'A1:E1'
  return book
}

export function changes(book: Workbook, buyers: CrmContact[], departments: CrmDepartment[]) {
  const sheet = book.getWorksheet('Buyers')
  if (!sheet || headers.some((h,i) => sheet.getCell(1,i+1).value !== h)) throw Error('Use the Contacts Excel template.')
  const contacts = new Map(buyers.filter(isBuyer).map(b => [b.id,b]))
  const groups = catalog(departments)
  const seen = new Set<string>()
  const edits: { id: string, department: CrmDepartment, previousDepartmentId: string, row: number }[] = []
  sheet.eachRow((r,row) => {
    const value = (i: number) => r.getCell(i).value ?? ''
    const choice = value(5)
    if (row === 1 || choice === '' || choice === 'No available departments') return
    const b = contacts.get(String(value(6)))
    if (!b || seen.has(b.id)) throw Error('Row ' + row + ': ineligible or duplicate buyer. Export again.')
    seen.add(b.id)
    const d = groups.get(idOf(b.retailer))?.get(String(choice))
    if (!d || typeof choice !== 'string') throw Error('Row ' + row + ': choose a valid department for this customer.')
    if (idOf(b.department) === d.id) return
    if (identity(b).some((v,i) => value(i+1) !== v) || value(7) !== idOf(b.retailer) || value(8) !== idOf(b.department))
      throw Error('Row ' + row + ': buyer details changed. Export again.')
    edits.push({ id: b.id, department: d, previousDepartmentId: idOf(b.department), row })
  })
  return edits
}

/** Exports the template, or imports a file once `confirmChanges` approves the number of changes. */
export async function exchange(upload?: { file: File, confirmChanges: (count: number) => Promise<boolean> }) {
  const file = upload?.file
  const { fetchAllContacts, fetchDepartments, importBuyerDepartment } = await import('./api')
  const book = new Workbook()
  if (file) {
    if (file.size > 15000000) throw Error('Choose a template under 15 MB.')
    try { await book.xlsx.load(await file.arrayBuffer()) }
    catch { throw Error('Cannot read this file. Choose a saved .xlsx template.') }
  }
  const [contacts, departments] = await Promise.all([fetchAllContacts(), fetchDepartments()])
  if (!upload) {
    const output = template(contacts, departments)
    const [sheet] = output.worksheets
    if (!sheet) throw Error('The Excel file could not be created. Try again.')
    await sheet.protect('', { autoFilter: true })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([await output.xlsx.writeBuffer()]))
    link.download = 'Buyer departments.xlsx'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    return 'Choose departments in the blue cells. Blank cells keep existing assignments.'
  }
  const edits = changes(book, contacts, departments)
  if (!edits.length) return 'No department changes found.'
  if (!(await upload.confirmChanges(edits.length))) return
  const staleCodes = new Set(['23514', 'PT409', '23503', 'P0002'])
  let saved = 0
  for (const { id, department, previousDepartmentId, row } of edits) {
    try {
      await importBuyerDepartment(id, idOf(department.retailer), department.id, previousDepartmentId || null)
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String((error as { code?: unknown }).code ?? '') : ''
      if (staleCodes.has(code)) {
        throw Error(saved + ' saved. Buyer or department changed at row ' + row + '. Export again.', { cause: error })
      }
      throw Error(saved + ' saved. Stopped at row ' + row + '. Check assignments before retrying.', { cause: error })
    }
    saved++
  }
  return saved + ' department assignments saved.'
}
