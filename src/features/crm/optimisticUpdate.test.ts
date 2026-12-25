/**
 * Issue #113: showing an edit at once, and undoing it when the save fails.
 */
import { QueryClient } from '@tanstack/react-query'
import { beforeEach, describe, expect, it } from 'vitest'
import { optimisticUpdate } from './optimisticUpdate'
import { itemAt } from '@/test/itemAt'

interface Row {
  id: string
  title: string | null
  customer: { id: string; name: string } | null
  department: { id: string; name: string } | null
}

const harbor = { id: 'c1', name: 'Harbor Goods' }
const northwind = { id: 'c2', name: 'Northwind Shops' }
const bedding = { id: 'd1', name: 'Bedding' }

const first: Row = { id: 'k1', title: 'BUYER', customer: null, department: null }
const second: Row = { id: 'k2', title: 'DMM', customer: northwind, department: null }

const segments = ['crm', 'contactSegment']
const triage = [...segments, 'triage']
const all = ['crm', 'allContacts']

let queryClient: QueryClient
const edit = (patch: Partial<Row>, id = 'k1') => optimisticUpdate<Row>(queryClient, [segments, all], id, patch)
const rowIn = (key: readonly unknown[], id = 'k1') =>
  queryClient.getQueryData<Row[]>(key)?.find((row) => row.id === id)

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(triage, [first, second])
})

describe('optimisticUpdate', () => {
  it('a list that has not loaded stays loading', async () => {
    // Known to the page, but nobody has opened it yet.
    queryClient.getQueryCache().build(queryClient, { queryKey: all })

    const undo = await edit({ title: 'VP' })
    expect(queryClient.getQueryState(all)).toMatchObject({ data: undefined, status: 'pending' })

    undo()
    expect(queryClient.getQueryState(all)).toMatchObject({ data: undefined, status: 'pending' })
  })

  it('a failed save restores every changed field, including a filled-in customer', async () => {
    const undo = await edit({ department: bedding, customer: harbor })
    expect(rowIn(triage)).toEqual({ ...first, department: bedding, customer: harbor })

    undo()
    expect(rowIn(triage)).toEqual(first)
  })

  it('a failed save restores a linked record that was replaced by another', async () => {
    const undo = await edit({ customer: harbor }, 'k2')
    undo()
    expect(rowIn(triage, 'k2')).toEqual(second)
  })

  it('a failed save does not overwrite a newer edit', async () => {
    const undoOlder = await edit({ title: 'VP', customer: harbor })
    await edit({ title: 'CEO' })

    undoOlder()
    // The newer title stays; the customer, not edited since, goes back.
    expect(rowIn(triage)).toEqual({ ...first, title: 'CEO' })
  })

  it.each([
    ['older first', [0, 1, 2]],
    ['newer first', [2, 1, 0]],
  ])('when every edit to a record fails, its saved values return (%s)', async (_name, order) => {
    const undos = [await edit({ title: 'VP' }), await edit({ customer: harbor }), await edit({ title: 'CEO' })]
    order.forEach((n) => itemAt(undos, n)())
    expect(rowIn(triage)).toEqual(first)
  })

  it('changes every loaded list that holds the record', async () => {
    const withoutRecord = [...segments, 'customer']
    const otherList = ['crm', 'meetings']
    queryClient.setQueryData(withoutRecord, [second])
    queryClient.setQueryData(all, [second, first])
    queryClient.setQueryData(otherList, [first])
    const untouched = queryClient.getQueryState(withoutRecord)

    const undo = await edit({ title: 'VP' })
    expect(rowIn(triage)?.title).toBe('VP')
    expect(rowIn(all)?.title).toBe('VP')
    expect(rowIn(all, 'k2')).toEqual(second)
    // Not written to at all, so an old list is never marked fresh.
    expect(queryClient.getQueryState(withoutRecord)).toBe(untouched)
    expect(rowIn(otherList)?.title).toBe('BUYER')

    undo()
    expect(rowIn(triage)?.title).toBe('BUYER')
    expect(rowIn(all)?.title).toBe('BUYER')
  })

  it('a load already running cannot put the old value back', async () => {
    let finish: (rows: Row[]) => void = () => {}
    const load = queryClient
      .fetchQuery({ queryKey: triage, queryFn: () => new Promise<Row[]>((resolve) => { finish = resolve }) })
      .catch(() => undefined)
    await edit({ title: 'VP' })
    finish([first, second])
    await load
    expect(rowIn(triage)?.title).toBe('VP')
  })
})
