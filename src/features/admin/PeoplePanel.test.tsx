/**
 * @vitest-environment happy-dom
 *
 * Issue #48 step 2: a null last sign-in must read "Never". formatDate returns
 * an em dash for null, so the old `formatDate(x) || 'Never'` could never show
 * "Never" — the fallback was dead code behind a truthy em dash.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AdminUser } from './api'

const users: AdminUser[] = [
  {
    id: 'u-1',
    email: 'never@pop.example',
    display_name: 'Never Signed In',
    avatar_url: null,
    status: 'active',
    created_at: null,
    last_sign_in_at: null,
    roles: ['sales'],
    apps: ['crm', 'pm'],
    crm_access: true,
    department_count: 0,
  },
  {
    id: 'u-2',
    email: 'once@pop.example',
    display_name: 'Signed In Once',
    avatar_url: null,
    status: 'inactive',
    created_at: null,
    // 2026-11-01T15:00:00Z is 10:00 AM EST on Nov 1 in New York — and Nov 1
    // under UTC too, so the expected label holds in any runner timezone.
    last_sign_in_at: '2026-11-01T15:00:00Z',
    roles: ['administrator'],
    apps: ['dam'],
    crm_access: false,
    department_count: 1,
  },
]

vi.mock('@/lib/supabase', () => ({
  SUPABASE_URL: 'https://example.supabase.co',
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
  },
}))

vi.mock('@/auth/auth', () => ({
  useAuth: vi.fn(() => ({ user: null, realUser: null, isAdmin: false, impersonating: false, logout: vi.fn() })),
}))

vi.mock('@/features/admin/queries', () => ({
  useAdminUsersQuery: vi.fn(() => ({ data: users, isLoading: false, isError: false, error: null, refetch: vi.fn() })),
}))

const { PeoplePanel } = await import('./PeoplePanel')

afterEach(() => {
  cleanup()
})

describe('PeoplePanel last sign-in column', () => {
  it('renders Never for a null last sign-in', () => {
    render(<PeoplePanel />)
    expect(screen.getByText('Never')).toBeTruthy()
  })

  it('renders the formatted date when the user has signed in', () => {
    render(<PeoplePanel />)
    expect(screen.getByText('Nov 1, 2026')).toBeTruthy()
  })
})

describe('PeoplePanel read-only retirement', () => {
  it('links to POP Admin Portal and renders read-only user rows without mutation controls', () => {
    render(<PeoplePanel />)

    const portalLink = screen.getByRole('link', {
      name: /Manage users, roles & app access in POP Admin Portal/i,
    })
    expect(portalLink.getAttribute('href')).toBe('https://admin.designflow.app/users')
    expect(portalLink.getAttribute('target')).toBe('_blank')
    expect(portalLink.getAttribute('rel')).toBe('noopener noreferrer')

    const usersFrame = screen.getByTitle('POP Users & Roles')
    expect(usersFrame.getAttribute('src')).toBe('https://admin.designflow.app/users?app=popcrm&embed=1')

    // Read-only badges are rendered
    expect(screen.getByText('Salesperson')).toBeTruthy()
    expect(screen.getByText('Administrator')).toBeTruthy()
    expect(screen.getByText('Yes')).toBeTruthy()
    expect(screen.getByText('No')).toBeTruthy()
    expect(screen.getByText('PIM')).toBeTruthy()
    expect(screen.getByText('DAM')).toBeTruthy()
    expect(screen.getByText('Active')).toBeTruthy()
    expect(screen.getAllByText('Inactive')).toHaveLength(2)

    // No mutation controls remain
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
    expect(screen.queryByRole('button', { name: /deactivate|reactivate/i })).toBeNull()
    const buttons = screen.getAllByRole('button')
    expect(buttons.map((b) => b.textContent)).toEqual([
      'Everyone',
      'Salespeople',
      'Administrators',
      'No CRM access',
      'Inactive',
    ])
  })
})
