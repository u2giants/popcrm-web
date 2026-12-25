/**
 * @vitest-environment happy-dom
 *
 * Global search cancels the requests of a search whose text was replaced
 * (issue #142). The real database library runs here over a fake network,
 * because it returns a cancelled request as an error value, not a throw.
 */
import { createElement } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createReportingCaches } from '@/lib/report'

const network = vi.hoisted(() => vi.fn<typeof fetch>())

vi.mock('@/lib/supabase', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabase: createClient('https://database.example', 'test-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: network },
    }),
  }
})

const { searchCrm } = await import('./api')
const { CommandSearch } = await import('@/components/app/CommandSearch')

const GROUPS = 4

function answer(rows: unknown[]) {
  return new Response(JSON.stringify(rows), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

// Stays open until its signal is cancelled, then fails the way a browser does.
function unanswered(init?: RequestInit) {
  return new Promise<Response>((_, reject) => {
    const cancel = () => reject(new DOMException('The operation was aborted.', 'AbortError'))
    if (init?.signal?.aborted) cancel()
    init?.signal?.addEventListener('abort', cancel)
  })
}

function cancelledFlags(term: string) {
  return network.mock.calls
    .filter(([input]) => String(input).includes(term))
    .map(([, init]) => init?.signal?.aborted)
}

beforeEach(() => {
  network.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('searchCrm cancelling', () => {
  it('cancels the previous search', async () => {
    network.mockImplementation(async (input, init) =>
      String(input).includes('second') ? answer([]) : unanswered(init),
    )
    // Same retry count and failure reporting as the live app (main.tsx).
    const client = new QueryClient({
      ...createReportingCaches(),
      defaultOptions: { queries: { retry: 1, retryDelay: 0 } },
    })
    render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(MemoryRouter, null, createElement(CommandSearch, { open: true, onClose: () => undefined })),
      ),
    )
    const input = screen.getByRole('textbox')

    fireEvent.change(input, { target: { value: 'first' } })
    await vi.waitFor(() => expect(cancelledFlags('first')).toEqual(Array(GROUPS).fill(false)))

    fireEvent.change(input, { target: { value: 'second' } })
    await screen.findByText(/No matches for/)
    // Time for a retry (retryDelay is 0) to have been sent, if there were one.
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(cancelledFlags('first')).toEqual(Array(GROUPS).fill(true))
    expect(cancelledFlags('second')).toEqual(Array(GROUPS).fill(false))
    expect(network).toHaveBeenCalledTimes(GROUPS * 2)
    expect(screen.queryByText(/failed/i)).toBeNull()
    expect(console.error).not.toHaveBeenCalled()
  })

  it('still reports a failed group', async () => {
    network.mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('crm_email_routing_queue')) {
        return new Response(JSON.stringify({ code: '57014', message: 'statement timeout' }), { status: 500 })
      }
      return answer(url.includes('crm_customer_picker_list') ? [{ id: 'c1', name: 'Example' }] : [])
    })

    const results = await searchCrm('example', 10, new AbortController().signal)

    expect(results.failedGroups).toEqual(['emails'])
    expect(results.customers).toHaveLength(1)
    expect(console.error).toHaveBeenCalledTimes(1)
    expect(console.error).toHaveBeenCalledWith('[CommandSearch.emails]', expect.anything())
  })

  it('a cancelled search is not a failed group', async () => {
    network.mockImplementation((_input, init) => unanswered(init))
    const controller = new AbortController()

    const search = searchCrm('example', 10, controller.signal)
    await vi.waitFor(() => expect(network).toHaveBeenCalledTimes(GROUPS))
    controller.abort()

    await expect(search).rejects.toMatchObject({ name: 'AbortError' })
    expect(network).toHaveBeenCalledTimes(GROUPS)
    expect(console.error).not.toHaveBeenCalled()
  })
})
