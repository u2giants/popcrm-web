/** Issue #116: the customer and department rule, written once. */
import { describe, expect, it } from 'vitest'
import type { CrmDepartment, Retailer } from '@/lib/types'
import { changeCustomer, changeDepartment, changeForDisplay, departmentOptions } from './customerDepartment'

const harbor = { id: 'c1', name: 'Harbor Goods' } as Retailer
const northwind = { id: 'c2', name: 'Northwind Shops' } as Retailer
const bedding = { id: 'd1', name: 'Bedding', retailer: harbor } as CrmDepartment
const lighting = { id: 'd2', name: 'Lighting', retailer: northwind } as CrmDepartment
const unowned = { id: 'd3', name: 'Samples', retailer: null } as CrmDepartment
const departments = [bedding, lighting, unowned]

describe('changeCustomer', () => {
  it('changing the customer clears a department from another customer', () => {
    expect(changeCustomer({ retailer: harbor, department: bedding }, 'c2', departments)).toStrictEqual({
      retailer: 'c2',
      department: null,
    })
  })

  it('keeps a department that still belongs', () => {
    // A missing department means "leave it", so it must not be in the change at all.
    expect(changeCustomer({ retailer: null, department: 'd1' }, 'c1', departments)).toStrictEqual({ retailer: 'c1' })
  })

  it('removing the customer clears its department', () => {
    expect(changeCustomer({ retailer: harbor, department: bedding }, '', departments)).toStrictEqual({
      retailer: null,
      department: null,
    })
  })

  it('clears a department it cannot confirm', () => {
    expect(changeCustomer({ retailer: harbor, department: 'gone' }, 'c1', departments).department).toBeNull()
    expect(changeCustomer({ retailer: harbor, department: 'gone' }, '', departments).department).toBeNull()
  })

  it('does not ask to clear a department that was never set', () => {
    expect(changeCustomer({ retailer: harbor, department: null }, 'c2', departments)).toStrictEqual({ retailer: 'c2' })
  })
})

describe('changeDepartment', () => {
  it('choosing a department fills in a missing customer', () => {
    expect(changeDepartment({ retailer: null }, 'd2', departments)).toStrictEqual({ department: 'd2', retailer: 'c2' })
  })

  it('never replaces a customer already chosen', () => {
    expect(changeDepartment({ retailer: harbor }, 'd2', departments)).toStrictEqual({ department: 'd2' })
  })

  it('leaves the customer alone when the department is cleared or has no customer', () => {
    expect(changeDepartment({ retailer: null }, '', departments)).toStrictEqual({ department: null })
    expect(changeDepartment({ retailer: null }, 'd3', departments)).toStrictEqual({ department: 'd3' })
  })
})

describe('departmentOptions', () => {
  it("offers only the customer's departments, or all of them without a customer", () => {
    expect(departmentOptions('c1', departments)).toEqual([{ value: 'd1', label: 'Bedding', hint: 'Harbor Goods' }])
    expect(departmentOptions('', departments).map((o) => o.value)).toEqual(['d1', 'd2', 'd3'])
  })
})

describe('changeForDisplay', () => {
  it('shows full records, and only for the fields that change', () => {
    const customers = new Map([['c1', harbor]])
    expect(changeForDisplay({ retailer: 'c1' }, customers, departments)).toStrictEqual({ retailer: harbor })
    expect(changeForDisplay({ department: null }, customers, departments)).toStrictEqual({ department: null })
    // Northwind is not in the customer list, so its department supplies it.
    expect(changeForDisplay({ department: 'd2', retailer: 'c2' }, customers, departments)).toStrictEqual({
      department: lighting,
      retailer: northwind,
    })
  })
})
