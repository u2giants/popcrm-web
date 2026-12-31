import { beforeEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.fn()
const from = vi.fn()

vi.mock('@/lib/supabase', () => ({
  supabase: { schema: () => ({ rpc, from }) },
}))

const api = await import('./api')

beforeEach(() => {
  rpc.mockReset()
  from.mockReset()
})

function failView(error: object) {
  const builder = {
    select: () => builder,
    limit: () => builder,
    order: () => builder,
    eq: () => builder,
    not: () => builder,
    range: () => builder,
    then: (resolve: (value: { data: null; error: object }) => void) => resolve({ data: null, error }),
  }
  from.mockReturnValue(builder)
}

describe('CRM API errors', () => {
  it.each([
    ['crm_contact_segment_counts', () => api.fetchContactSegmentCounts()],
    ['crm_contact_segment_list', () => api.fetchContactSegment('customer')],
    ['crm_contact_segment_list', () => api.fetchAllContacts()],
    ['contact_ext', () => api.fetchDefunctContacts()],
  ] as const)('surfaces a missing %s without retrying another read', async (view, read) => {
    const error = { code: 'PGRST205', message: 'object is missing' }
    failView(error)

    await expect(read()).rejects.toBe(error)
    expect(from).toHaveBeenCalledExactlyOnceWith(view)
  })

  it.each([
    ['crm_customer_segment_list', () => api.fetchRetailers()],
    ['crm_customer_segment_counts', () => api.fetchCustomerSegmentCounts()],
    ['crm_email_routing_recent', () => api.fetchEmailMessages()],
  ] as const)('surfaces a missing %s without a table fallback', async (fn, read) => {
    const error = { code: 'PGRST202', message: 'function is missing' }
    rpc.mockResolvedValue({ data: null, error })

    await expect(read()).rejects.toBe(error)
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc.mock.calls[0]?.[0]).toBe(fn)
    expect(from).not.toHaveBeenCalled()
  })

  it.each(['42P01', 'XX001'])('preserves the original counts error %s', async (code) => {
    const error = { code, message: 'cache lookup failed: type 12345 does not exist' }
    failView(error)

    await expect(api.fetchContactSegmentCounts()).rejects.toBe(error)
    expect(from).toHaveBeenCalledExactlyOnceWith('crm_contact_segment_counts')
  })

  it('does not swallow an unrelated error whose message says "does not exist"', async () => {
    const error = {
      code: 'XX001',
      message: 'cache lookup failed: type 12345 does not exist',
    }
    rpc.mockResolvedValue({ data: null, error })

    await expect(api.updateContact('c1', { name: 'Contact' })).rejects.toMatchObject({
      code: 'XX001',
      message: error.message,
    })
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('does not swallow an unrelated error whose message says "could not find"', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '500', message: 'worker could not find the queue' } })

    await expect(api.updateContact('c1', { name: 'Contact' })).rejects.toMatchObject({ code: '500' })
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('does not treat a codeless error with missing-object wording as missing', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'relation "api.crm_contact_list" does not exist' } })

    await expect(api.updateContact('c1', { name: 'Contact' })).rejects.toMatchObject({
      message: 'relation "api.crm_contact_list" does not exist',
    })
    expect(rpc).toHaveBeenCalledTimes(1)
  })
})
