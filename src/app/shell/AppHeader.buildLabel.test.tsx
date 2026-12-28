/**
 * @vitest-environment happy-dom
 *
 * Issue #121: the header's build label comes from the <meta> tags in index.html,
 * so the commit number never changes the names of the built files.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AppHeader } from './AppHeader'

vi.mock('@/lib/supabase', () => ({ supabase: {} }))
vi.mock('@/auth/auth', () => ({
  useAuth: () => ({ user: null, isAdmin: false, impersonating: false, logout: vi.fn() }),
}))
vi.mock('@/features/crm/queries', () => ({
  crmKeys: { all: ['crm'] },
  useFirefliesHealth: () => ({ isLoading: true }),
}))

function renderHeader(meta: Record<string, string>) {
  for (const [name, content] of Object.entries(meta)) {
    const tag = document.createElement('meta')
    tag.name = name
    tag.content = content
    document.head.append(tag)
  }
  const noop = () => {}
  return render(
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
}

afterEach(() => {
  cleanup()
  document.head.replaceChildren()
})

describe('header build label', () => {
  it.each([
    ['2026-12-25T00:30:00Z', /^Dec 24, 2026, 7:30\sPM EST$/],
    ['2026-07-01T12:05:00Z', /^Jul 1, 2026, 8:05\sAM EDT$/],
  ])('shows commit and New York date from version data (%s)', (date, expected) => {
    renderHeader({ 'build-commit': 'abc1234', 'build-date': date })
    expect(screen.getByText('#abc1234')).toBeTruthy()
    expect(screen.getByText(expected)).toBeTruthy()
  })

  it.each<[string, Record<string, string>]>([
    ['missing', {}],
    ['empty', { 'build-commit': '', 'build-date': '2026-12-25T00:30:00Z' }],
    ['not a commit', { 'build-commit': '<!doctype html>', 'build-date': '2026-12-25T00:30:00Z' }],
  ])('hides the build label when version data is invalid (%s)', (_case, meta) => {
    renderHeader(meta)
    expect(screen.queryByText(/^#/)).toBeNull()
    expect(screen.queryByText(/2026/)).toBeNull()
  })

  it.each([['not-a-date'], ['']])('shows the commit without an invalid date (%j)', (date) => {
    const { container } = renderHeader({ 'build-commit': 'abc1234', 'build-date': date })
    expect(screen.getByText('#abc1234')).toBeTruthy()
    expect(container.textContent).not.toMatch(/Invalid|not-a-date/)
  })
})
