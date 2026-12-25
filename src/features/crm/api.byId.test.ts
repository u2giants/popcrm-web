// Issue #130: a linked record outside the loaded rows is read on its own, from
// the same view as its list. Removed and failed must stay different answers.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const maybeSingle = vi.fn()
const eq = vi.fn<(column: string, value: string) => object>(() => ({ maybeSingle }))
const from = vi.fn<(view: string) => object>(() => ({ select: () => ({ eq }) }))
vi.mock('@/lib/supabase', () => ({ supabase: { schema: () => ({ from }) } }))

const api = await import('./api')

beforeEach(() => {
  vi.clearAllMocks()
})

describe.each([
  {
    read: api.fetchEmailById,
    view: 'crm_email_routing_queue',
    row: { id: 'r1', subject: 'Spring order', company_id: 'c1', company_name: 'Acme' },
    shown: { id: 'r1', subject: 'Spring order', retailer: { id: 'c1', name: 'Acme' } },
  },
  {
    read: api.fetchCustomerById,
    view: 'crm_customer_list',
    row: { id: 'r1', name: 'Acme', customer_status: 'OTHER' },
    shown: { id: 'r1', name: 'Acme', customer_status: 'OTHER' },
  },
])('one record from $view', ({ read, view, row, shown }) => {
  it('found', async () => {
    maybeSingle.mockResolvedValue({ data: row, error: null })
    expect(await read('r1')).toMatchObject(shown)
    expect(from).toHaveBeenCalledWith(view)
    expect(eq).toHaveBeenCalledWith('id', 'r1')
  })

  it('missing', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: null })
    expect(await read('r1')).toBeNull()
  })

  it('error', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: new Error('timeout') })
    await expect(read('r1')).rejects.toThrow('timeout')
  })
})
