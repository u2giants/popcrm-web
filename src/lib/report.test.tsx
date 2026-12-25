/**
 * @vitest-environment happy-dom
 *
 * Issue #138: maintainers learn that a screen broke, without customer data
 * leaving the browser. Every name and address here is invented.
 */
import { QueryClient, QueryClientProvider, useMutation, useQuery } from '@tanstack/react-query'
import { act } from '@testing-library/react'
import type { ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ErrorBoundary } from '@/components/app/ErrorBoundary'
import { logError } from './errors'
import {
  CLIENT_ERROR_URL,
  createReportingCaches,
  PrivateMessageError,
  reactErrorHandlers,
  redact,
  reportError,
  reportUnhandledErrors,
  sendKeptReport,
  startReporting,
} from './report'

const URL = 'https://reports.example/s/client-error'
const send = vi.fn<typeof fetch>()
let token: string | null = 'signed-in'

const sent = () => send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>)
/** Let deferred reports and their token lookups finish. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)))

beforeEach(() => {
  token = 'signed-in'
  send.mockReset().mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', send)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  sessionStorage.clear()
  window.history.replaceState({}, '', '/customers')
  startReporting({ url: URL, getToken: async () => token })
})

afterEach(() => {
  startReporting({ url: null, getToken: async () => null })
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('redact', () => {
  it.each([
    ['no access for jane.doe@shop.example today', 'no access for [email] today'],
    ['duplicate key violates "contact_email_key"', 'duplicate key violates [text]'],
    ["customer 'Macy's East' is missing", 'customer [text] is missing'],
    ['bad value “Acme Stores” here', 'bad value [text] here'],
    ['bad value ‘Acme Stores’ here', 'bad value [text] here'],
    ['bad value `Acme Stores` here', 'bad value [text] here'],
    ['bad value "Acme Stores never closed', 'bad value [text]'],
    ["bad value 'Acme Stores never closed", 'bad value [text]'],
    ['Key (name)=(Acme Stores) already exists', 'Key (name)=[text] already exists'],
    ['call +1 (212) 555-0100 now', 'call [number] now'],
    ['order 1234567 failed', 'order [number] failed'],
    ['row 6f1c2b1e-0d5b-4b7e-9a39-2f8f6f0f7a11 failed', 'row [id] failed'],
    ['token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl', 'token [id]'],
    ['https://crm.example/a.js?q=acme#x failed', 'https://crm.example/a.js failed'],
  ])('removes addresses and quoted values: %s', (input, expected) => {
    expect(redact(input)).toBe(expected)
  })

  it('keeps ordinary error text readable', () => {
    const text = "Can't read properties of undefined. AI request failed: 500"
    expect(redact(text)).toBe(text)
  })

  it('is short and one line, even for a huge message', () => {
    const cleaned = redact('first\nsecond '.repeat(100_000))
    expect(cleaned.length).toBeLessThanOrEqual(200)
    expect(cleaned).not.toContain('\n')
  })
})

describe('reportError', () => {
  it('sends only the agreed fields, with the sign-in', async () => {
    window.history.replaceState({}, '', '/customers/Acme-1?search=acme#x')
    reportError('ContactDrawer.saveEdit', {
      name: 'PostgrestError',
      code: '57014',
      message: 'canceling statement due to statement timeout',
      details: 'jane.doe@shop.example',
      hint: 'Acme Stores',
    })
    await settle()

    expect(sent()).toEqual([
      {
        area: 'ContactDrawer.saveEdit',
        name: 'PostgrestError',
        code: '57014',
        message: 'canceling statement due to statement timeout',
        path: '/customers/:id',
        commit: null,
      },
    ])
    expect(send.mock.calls[0][0]).toBe(URL)
    expect(new Headers(send.mock.calls[0][1]?.headers).get('authorization')).toBe('Bearer signed-in')
  })

  it.each(['P0001', '23505', '22023', '42501', 'PGRST100'])(
    'withholds the text our own database functions may put a name in: %s',
    async (code) => {
      reportError('CreateCustomerDialog.save', { code, message: 'a customer named Acme Stores already exists' })
      await settle()
      expect(sent()).toEqual([expect.objectContaining({ code, message: '[database message withheld]' })])
    },
  )

  it('withholds a message that names a customer', async () => {
    logError('MergeCustomersDialog.confirm', new PrivateMessageError('Acme Stores now has a conflict'))
    await settle()
    expect(sent()).toEqual([expect.objectContaining({ name: 'PrivateMessageError', message: '[message withheld]' })])
  })

  it('never throws while reporting', async () => {
    const circular: Record<string, unknown> = { message: 'circular' }
    circular.self = circular
    const hostile = {
      get message(): string {
        throw new Error('unreadable')
      },
    }
    for (const value of [circular, hostile, null, undefined, 7, 'text', Symbol('x'), 'y'.repeat(5_000_000)]) {
      expect(() => reportError('test', value)).not.toThrow()
    }
    await settle()
    expect(sent().map((r) => r.message)).toContain('circular')
  })

  it('sends at most ten per page', async () => {
    for (let i = 0; i < 1_000; i++) reportError(`area${i}`, new Error('storm'))
    await settle()
    expect(send).toHaveBeenCalledTimes(10)
  })

  it('counts a repeated failure once', async () => {
    for (let i = 0; i < 50; i++) reportError('query.notes', new Error('Failed to fetch'))
    reportError('query.tasks', new Error('Failed to fetch'))
    await settle()
    expect(sent().map((r) => r.area)).toEqual(['query.notes', 'query.tasks'])
  })

  it('a failed report is dropped silently', async () => {
    // An unhandled rejection here would fail the test run by itself.
    send.mockRejectedValue(new TypeError('Failed to fetch'))
    reportError('query.notes', new Error('down'))
    await settle()

    expect(send).toHaveBeenCalledTimes(1)
    expect(console.error).not.toHaveBeenCalled()
  })

  it('keeps the last failure from while signed out and sends it once after sign-in', async () => {
    token = null
    reportError('first', new Error('one'))
    await settle()
    reportError('second', new Error('for jane.doe@shop.example'))
    await settle()
    expect(send).not.toHaveBeenCalled()
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('jane')

    token = 'signed-in'
    sendKeptReport()
    await settle()
    sendKeptReport()
    await settle()
    expect(sent()).toEqual([expect.objectContaining({ area: 'second', message: 'for [email]' })])
  })

  it('does nothing at all while there is no receiver', async () => {
    // Step 3 sets the address, once the receiving route is live.
    expect(CLIENT_ERROR_URL).toBeNull()
    startReporting({ url: CLIENT_ERROR_URL, getToken: async () => null })
    reportError('test', new Error('unseen'))
    sendKeptReport()
    await settle()
    expect(send).not.toHaveBeenCalled()
    expect(sessionStorage.length).toBe(0)
    expect(console.error).not.toHaveBeenCalled()
  })
})

describe('one failure gives one report', () => {
  let root: Root

  async function show(children: ReactNode) {
    const client = new QueryClient({ ...createReportingCaches(), defaultOptions: { queries: { retry: false } } })
    root = createRoot(document.createElement('div'), reactErrorHandlers)
    await act(async () => root.render(<QueryClientProvider client={client}>{children}</QueryClientProvider>))
    await settle()
  }
  afterEach(() => act(async () => root.unmount()))

  function Broken(): never {
    throw new Error('broken screen')
  }

  it('a screen that cannot be drawn', async () => {
    await show(
      <ErrorBoundary>
        <Broken />
      </ErrorBoundary>,
    )
    expect(sent()).toEqual([expect.objectContaining({ area: 'ErrorBoundary:page', message: 'broken screen' })])
  })

  it('a screen that nothing catches still reaches the console too', async () => {
    // Inside act(), React hands the error to the test instead of to the handler.
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false)
    root = createRoot(document.createElement('div'), reactErrorHandlers)
    root.render(<Broken />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    expect(sent()).toEqual([expect.objectContaining({ area: 'react.uncaught' })])
    expect(console.error).toHaveBeenCalledWith('[react.uncaught]', expect.any(Error))
  })

  it('a list that does not load, without the search text in its key', async () => {
    function List() {
      useQuery({ queryKey: ['crm', 'commandSearch', 'acme'], queryFn: () => Promise.reject(new Error('no list')) })
      return null
    }
    await show(<List />)
    expect(sent()).toEqual([expect.objectContaining({ area: 'query.commandSearch', message: 'no list' })])
    expect(JSON.stringify(sent())).not.toContain('acme')
  })

  it('a save that fails is named after its screen when the screen logs it', async () => {
    let save: () => Promise<unknown> = async () => {}
    function Form() {
      const { mutateAsync } = useMutation({ mutationFn: () => Promise.reject(new Error('not saved')) })
      save = () => mutateAsync().catch((error: unknown) => logError('NoteDrawer.save', error))
      return null
    }
    await show(<Form />)
    await act(async () => void (await save()))
    await settle()
    expect(sent()).toEqual([expect.objectContaining({ area: 'NoteDrawer.save', message: 'not saved' })])
  })

  it('a failure in an event handler or a forgotten promise', async () => {
    const target = new EventTarget()
    reportUnhandledErrors(target as unknown as Window)
    await show(null)
    target.dispatchEvent(Object.assign(new Event('error'), { error: new Error('click failed') }))
    target.dispatchEvent(Object.assign(new Event('error'), { error: null, message: 'ResizeObserver loop' }))
    target.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error('forgotten') }))
    await settle()
    expect(sent().map((r) => [r.area, r.message])).toEqual([
      ['window', 'click failed'],
      ['promise', 'forgotten'],
    ])
  })
})
