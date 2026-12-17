import { Workbook } from 'exceljs'
import type { Buyer, CrmDepartment } from '@/lib/types'
import { idOf, relatedName } from './format'

const headers = ['Customer', 'Buyer', 'Email', 'Current department', 'Choose department', 'Contact ID', 'Customer ID', 'Previous ID']

function catalog(departments: CrmDepartment[]) {
  const groups = new Map<string, Map<string, CrmDepartment>>()
  const valid = departments.filter(d => d.active !== false && d.name && idOf(d.retailer))
  for (const d of valid) {
    const company = idOf(d.retailer)
    for (const key of [company, '']) {
      const choices = groups.get(key) ?? new Map<string, CrmDepartment>()
      const label = key ? d.name : relatedName(d.retailer) + ' — ' + d.name
      let value = label
      if (choices.has(value)) value += ' (' + d.id + ')'
      choices.set(value, d)
      groups.set(key, choices)
    }
  }
  return groups
}

function identity(b: Buyer) {
  return [relatedName(b.retailer), b.name || '', b.email || '', relatedName(b.department)]
}

export function template(buyers: Buyer[], departments: CrmDepartment[]) {
  const book = new Workbook()
  const sheet = book.addWorksheet('Buyers', { views: [{ state: 'frozen', ySplit: 1 }] })
  const lists = book.addWorksheet('Choices', { state: 'hidden' })
  const ranges = new Map<string, string>()
  for (const [key, options] of catalog(departments)) {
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

export function changes(book: Workbook, buyers: Buyer[], departments: CrmDepartment[]) {
  const sheet = book.getWorksheet('Buyers')
  if (!sheet || headers.some((h,i) => sheet.getCell(1,i+1).value !== h)) throw Error('Use the Contacts Excel template.')
  const contacts = new Map(buyers.map(b => [b.id,b]))
  const groups = catalog(departments)
  const seen = new Set<string>()
  const edits: { id: string, department: CrmDepartment, row: number }[] = []
  sheet.eachRow((r,row) => {
    const value = (i: number) => r.getCell(i).value ?? ''
    const choice = value(5)
    if (row === 1 || choice === '' || choice === 'No available departments') return
    const b = contacts.get(String(value(6)))
    if (!b || seen.has(b.id)) throw Error('Row ' + row + ': missing or duplicate buyer. Export again.')
    seen.add(b.id)
    const d = groups.get(idOf(b.retailer))?.get(String(choice))
    if (!d || typeof choice !== 'string') throw Error('Row ' + row + ': choose a valid department for this customer.')
    if (idOf(b.department) === d.id) return
    if (identity(b).some((v,i) => value(i+1) !== v) || value(7) !== idOf(b.retailer) || value(8) !== idOf(b.department))
      throw Error('Row ' + row + ': buyer details changed. Export again.')
    edits.push({ id: b.id, department: d, row })
  })
  return edits
}

export async function exchange(file?: File) {
  const { fetchAllContacts, fetchDepartments, updateBuyer } = await import('./api')
  const book = new Workbook()
  if (file) {
    if (file.size > 15000000) throw Error('Choose a template under 15 MB.')
    try { await book.xlsx.load(await file.arrayBuffer()) }
    catch { throw Error('Cannot read this file. Choose a saved .xlsx template.') }
  }
  const [buyers, departments] = await Promise.all([fetchAllContacts(), fetchDepartments()])
  if (!file) {
    const output = template(buyers, departments)
    await output.worksheets[0].protect('', { autoFilter: true })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([await output.xlsx.writeBuffer()]))
    link.download = 'Buyer departments.xlsx'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    return 'Choose departments in the blue cells. Blank cells keep existing assignments.'
  }
  const edits = changes(book, buyers, departments)
  if (!edits.length) return 'No department changes found.'
  if (!window.confirm('Update department assignments for ' + edits.length + ' contacts?')) return
  let saved = 0
  for (const { id, department, row } of edits) {
    try { await updateBuyer(id, { department, retailer: department.retailer }) }
    catch { throw Error(saved + ' saved. Stopped at row ' + row + '. Check assignments before retrying.') }
    saved++
  }
  return saved + ' department assignments saved.'
}
