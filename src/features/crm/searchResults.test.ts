/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { startReporting } from '@/lib/report'

import { failedSearchGroups, rowsOrReport } from './searchResults'
import { itemAt } from '@/test/itemAt'

describe('rowsOrReport', () => {
  afterEach(() => vi.restoreAllMocks())

  it('returns successful rows', () => {
    expect(rowsOrReport('customers', { data: [{ id: '1' }], error: null })).toEqual([{ id: '1' }])
  })

  it('reports one failed group and lets the other search groups render', () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    expect(rowsOrReport('emails', { data: null, error: { code: '57014' } })).toEqual([])
    expect(report).toHaveBeenCalledWith(
      '[CommandSearch.emails]',
      expect.objectContaining({ cause: { code: '57014' } }),
    )
  })

  it('tells the maintainers which group failed, never the search text', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const send = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', send)
    startReporting({ url: 'https://reports.example', getToken: async () => 'signed-in' })
    try {
      const message = 'failed to parse logic tree ((name.ilike.%acme%,email.ilike.%acme%))'
      rowsOrReport('contacts', { data: null, error: { code: 'PGRST100', message } })
      rowsOrReport('emails', { data: null, error: { message } })
      await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))

      const bodies = send.mock.calls.map(([, init]) => String(init?.body))
      expect(JSON.parse(itemAt(bodies, 0))).toMatchObject({ area: 'CommandSearch.contacts', code: 'PGRST100' })
      expect(JSON.parse(itemAt(bodies, 1))).toMatchObject({ area: 'CommandSearch.emails' })
      expect(bodies.join()).not.toContain('acme')
    } finally {
      startReporting({ url: null, getToken: async () => null })
      vi.unstubAllGlobals()
    }
  })
})

describe('failedSearchGroups', () => {
  it('names only the groups that failed', () => {
    expect(
      failedSearchGroups({
        customers: { data: [{ id: '1' }], error: null },
        contacts: { data: null, error: { code: '57014' } },
        opportunities: { data: [], error: null },
        emails: { data: null, error: { code: '42P01' } },
      }),
    ).toEqual(['contacts', 'emails'])
  })

  it('returns an empty list when every group succeeded', () => {
    expect(
      failedSearchGroups({
        customers: { data: [], error: null },
        emails: { data: null, error: null },
      }),
    ).toEqual([])
  })
})
