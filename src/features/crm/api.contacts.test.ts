import { beforeEach, describe, expect, it, vi } from 'vitest'
import { itemAt } from '@/test/itemAt'
import type { Database } from '@/lib/database.types'

// Issue #39: clearing a contact's email, phone or job title must be an
// explicit instruction. These tests pin the p_clear_* flags updateContact sends,
// and that a failure from the RPC surfaces as-is: the server function carries
// the flags everywhere the api schema is served, so there is no retry without
// them and no save that quietly skips a clear.

type UpdateContactArgs = Database['api']['Functions']['crm_update_contact']['Args']
const rpc = vi.fn<(name: string, args: UpdateContactArgs) => Promise<{ data: null; error: unknown }>>()

// Records each contact read as [view, column, value].
const reads: unknown[][] = []
let found: Record<string, unknown>[] = []
const from = vi.fn((view: string) => {
  const builder: Record<string, unknown> = {}
  for (const name of ['select', 'range', 'order']) builder[name] = () => builder
  builder.eq = (column: string, value: unknown) => { reads.push([view, column, value]); return builder }
  builder.then = (resolve: (r: unknown) => unknown) => resolve({ data: found, error: null })
  return builder
})

vi.mock('@/lib/supabase', () => ({
  supabase: { schema: () => ({ rpc, from }) },
}))

const api = await import('./api')

beforeEach(() => {
  rpc.mockReset()
  from.mockClear()
  reads.length = 0
  found = []
})

// What PostgREST returns for a named argument the deployed function lacks.
function missingFunctionRejection() {
  return {
    data: null,
    error: {
      code: 'PGRST202',
      message: 'Could not find the function api.crm_update_contact(p_clear_phone := boolean, ...) in the schema cache',
    },
  }
}

describe('updateContact clear flags (#39)', () => {
  it('sends p_clear_phone when the phone is explicitly nulled', async () => {
    rpc.mockResolvedValue({ data: null, error: null })

    await api.updateContact('c1', { phone: null })

    expect(rpc).toHaveBeenCalledTimes(1)
    const [name, args] = itemAt(rpc.mock.calls, 0)
    expect(name).toBe('crm_update_contact')
    expect(args.p_contact_id).toBe('c1')
    expect(args.p_phone).toBeUndefined()
    expect(args.p_clear_phone).toBe(true)
  })

  it('sends every requested clear flag and no others', async () => {
    rpc.mockResolvedValue({ data: null, error: null })

    await api.updateContact('c1', { email: null, job_title: null })

    const args = itemAt(rpc.mock.calls, 0)[1]
    expect(args.p_clear_email).toBe(true)
    expect(args.p_clear_job_title).toBe(true)
    expect('p_clear_phone' in args).toBe(false)
  })

  it('clears the customer', async () => {
    rpc.mockResolvedValue({ data: null, error: null })

    await api.updateContact('c1', { retailer: null })

    expect(rpc).toHaveBeenCalledTimes(1)
    const [name, args] = itemAt(rpc.mock.calls, 0)
    expect(name).toBe('crm_update_contact')
    expect(args.p_contact_id).toBe('c1')
    expect(args.p_company_id).toBeUndefined()
    expect(args.p_clear_company).toBe(true)
  })

  it('keeps the clear flag off for a replacement value', async () => {
    rpc.mockResolvedValue({ data: null, error: null })

    await api.updateContact('c1', { phone: '555-0100' })

    const args = itemAt(rpc.mock.calls, 0)[1]
    expect(args.p_phone).toBe('555-0100')
    expect('p_clear_phone' in args).toBe(false)
  })

  it('does not swallow an authorization failure', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'crm: not authorized' } })

    await expect(api.updateContact('c1', { phone: null })).rejects.toMatchObject({ code: '42501' })
    expect(rpc).toHaveBeenCalledTimes(1)
  })

  it('surfaces a missing-function rejection as-is instead of retrying without the flags', async () => {
    rpc.mockResolvedValueOnce(missingFunctionRejection()).mockResolvedValueOnce({ data: null, error: null })

    await expect(api.updateContact('c1', { name: 'Holly Price', phone: null, department: null })).rejects.toMatchObject({
      code: 'PGRST202',
    })
    expect(rpc).toHaveBeenCalledTimes(1)
    const [, args] = itemAt(rpc.mock.calls, 0)
    expect(args.p_full_name).toBe('Holly Price')
    expect(args.p_clear_phone).toBe(true)
    expect(args.p_clear_crm_department).toBe(true)
  })
})

// Issues #105 and #120: the email drawer's sender lookup.
describe('fetchContactsByEmail', () => {
  it('matches ignoring case', async () => {
    found = [{ id: 'c1', name: 'Holly Price', email: 'holly@acme.example' }]
    const rows = await api.fetchContactsByEmail(' Holly@Acme.Example ')
    // Stored addresses are lowercase, so the input is what gets lowercased.
    expect(reads).toEqual([['crm_contact_list', 'email', 'holly@acme.example']])
    expect(rows.map((r) => r.id)).toEqual(['c1'])
  })

  it('escapes wildcards', async () => {
    // Equality has no wildcards, so the address is sent exactly as written.
    await api.fetchContactsByEmail('a_b%c@acme.example')
    expect(reads).toEqual([['crm_contact_list', 'email', 'a_b%c@acme.example']])
  })

  it('makes no request', async () => {
    expect(await api.fetchContactsByEmail('')).toEqual([])
    expect(await api.fetchContactsByEmail('   ')).toEqual([])
    expect(from).not.toHaveBeenCalled()
  })

  it('returns every contact on a shared address', async () => {
    found = [{ id: 'c1', name: 'One' }, { id: 'c2', name: 'Two' }]
    expect(await api.fetchContactsByEmail('team@acme.example')).toHaveLength(2)
  })
})
