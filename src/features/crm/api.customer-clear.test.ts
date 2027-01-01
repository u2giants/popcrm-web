import { beforeEach, expect, it, vi } from 'vitest'

const select = vi.fn()
const eq = vi.fn().mockReturnValue({ select })
const update = vi.fn().mockReturnValue({ eq })
const from = vi.fn().mockReturnValue({ update })

vi.mock('@/lib/supabase', () => ({
  supabase: { schema: () => ({ from }) },
}))

const api = await import('./api')

beforeEach(() => {
  vi.clearAllMocks()
  select.mockResolvedValue({ data: [{ id: 'record-1' }], error: null })
})

it.each([
  ['meeting_note', api.updateMeetingNote],
  ['note', api.updateNote],
  ['task', api.updateTask],
  ['opportunity', api.updateOpportunity],
] as const)('clears the customer on %s', async (table, save) => {
  await save('record-1', { customer: null })

  expect(from).toHaveBeenCalledExactlyOnceWith(table)
  expect(update).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ company_id: null }))
  expect(eq).toHaveBeenCalledExactlyOnceWith('id', 'record-1')
  expect(select).toHaveBeenCalledExactlyOnceWith('id')
})

it('rejects clearing the customer on a department before writing', async () => {
  await expect(api.updateDepartment('record-1', { customer: null }))
    .rejects.toThrow('A department needs a customer.')
  expect(update).not.toHaveBeenCalled()
})
