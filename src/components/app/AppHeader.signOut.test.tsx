/**
 * @vitest-environment happy-dom
 *
 * Issue #140: a sign-out that fails must say so. The CRM already looks signed
 * out by then, while the session is still stored in the browser.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AppHeader } from './AppHeader'

const { logout, toastError, reportError } = vi.hoisted(() => ({
  logout: vi.fn<() => Promise<void>>(),
  toastError: vi.fn(),
  reportError: vi.fn(),
}))

vi.mock('sonner', () => ({ toast: { error: toastError } }))
vi.mock('@/lib/report', () => ({ reportError }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/auth/auth', () => ({
  useAuth: () => ({ user: null, isAdmin: false, impersonating: false, logout }),
}))
vi.mock('@/features/crm/queries', () => ({
  crmKeys: { all: ['crm'] },
  useFirefliesHealth: () => ({ isLoading: true }),
}))

async function chooseLogOut() {
  const noop = () => {}
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <AppHeader
          onOpenMobileNav={noop}
          onOpenSearch={noop}
          theme="light"
          onToggleTheme={noop}
          density="comfortable"
          onToggleDensity={noop}
        />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  const menu = container.querySelector('button[aria-haspopup="menu"]')
  if (!menu) throw new Error('user menu not found')
  fireEvent.keyDown(menu, { key: 'Enter' })
  fireEvent.click(await screen.findByRole('menuitem', { name: 'Log out' }))
  await waitFor(() => expect(logout).toHaveBeenCalledTimes(1))
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  logout.mockReset()
  toastError.mockReset()
  reportError.mockReset()
})

it('shows and reports a sign-out that failed', async () => {
  const failure = new Error('service unavailable')
  logout.mockRejectedValue(failure)
  await chooseLogOut()
  await waitFor(() => expect(toastError).toHaveBeenCalledWith('Sign-out did not finish', expect.anything()))
  expect(reportError).toHaveBeenCalledWith('AppHeader.signOut', failure)
})

it('says nothing when sign-out works', async () => {
  logout.mockResolvedValue()
  await chooseLogOut()
  expect(toastError).not.toHaveBeenCalled()
})
