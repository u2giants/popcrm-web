/**
 * @vitest-environment happy-dom
 *
 * #58: a failed AI-config query must show an error state with a retry, never
 * the "No AI model config" empty state; and a bogus ?tab= value must fall
 * back to General instead of rendering a blank page.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { AI_MODEL_FIELDS } from '@/features/crm/constants'

vi.mock('@/lib/supabase', () => ({
  SUPABASE_URL: 'https://example.supabase.co',
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
  },
}))
vi.mock('@/features/crm/components/IgnoreRulesPanel', () => ({
  IgnoreRulesPanel: () => <p>Not-customer rules panel</p>,
}))
vi.mock('@/features/admin/PeoplePanel', () => ({ PeoplePanel: () => null }))
vi.mock('@/features/admin/AssignmentsPanel', () => ({ AssignmentsPanel: () => null }))
vi.mock('@/features/admin/AccessHistoryPanel', () => ({ AccessHistoryPanel: () => null }))

const refetch = vi.fn()
const aiConfigsState: { data?: unknown[]; isPending: boolean; isError: boolean } = {
  data: undefined,
  isPending: false,
  isError: true,
}

vi.mock('@/features/crm/queries', () => ({
  listData: <T,>(data: T[] | undefined): T[] => data ?? [],
  useAiConfigsQuery: vi.fn(() => ({ ...aiConfigsState, refetch })),
  useIgnoreRulesQuery: vi.fn(() => ({ data: [] })),
  useFirefliesHealth: vi.fn(() => ({ data: false })),
}))
const authState = vi.hoisted(() => ({
  current: { isAdmin: false, user: undefined as { roles?: string[] } | undefined },
}))
vi.mock('@/auth/auth', () => ({ useAuth: vi.fn(() => authState.current) }))

const { SettingsPage } = await import('./SettingsPage')

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SettingsPage />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  refetch.mockClear()
  authState.current = { isAdmin: false, user: undefined }
})

afterEach(cleanup)

describe('SettingsPage (#58)', () => {
  it('shows a load failure with retry instead of "No AI model config"', () => {
    renderAt('/settings')

    expect(screen.getByText('Could not load AI model config')).toBeTruthy()
    expect(screen.queryByText('No AI model config')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /retry/i }))
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('falls back to General for an unknown ?tab= value instead of a blank page', () => {
    renderAt('/settings?tab=does-not-exist')

    expect(screen.getByRole('tab', { name: 'General', selected: true })).toBeTruthy()
    expect(screen.getByText('AI model configuration')).toBeTruthy()
  })

  it('keeps admin tabs away from a non-admin', () => {
    renderAt('/settings?tab=people')

    expect(screen.getByRole('tab', { name: 'General', selected: true })).toBeTruthy()
    expect(screen.queryByText('People & permissions')).toBeNull()
  })

  it('keeps the honest empty state when the query succeeds with no rows', () => {
    authState.current = { isAdmin: true, user: { roles: ['administrator'] } }
    aiConfigsState.isError = false
    aiConfigsState.data = []

    renderAt('/settings')

    expect(screen.getByText('No AI model config')).toBeTruthy()
    expect(screen.queryByText('Could not load AI model config')).toBeNull()
    const portalLink = screen.getByRole('link', { name: /Manage AI Settings in POP Admin Portal/i })
    expect(portalLink.getAttribute('href')).toBe('https://admin.designflow.app/ai-settings?app=popcrm')
    expect(screen.queryAllByRole('combobox')).toHaveLength(0)

    aiConfigsState.data = undefined
    aiConfigsState.isError = true
  })

  it('renders embedded POP Admin AI Settings for admins when switching to AI Settings tab', () => {
    authState.current = { isAdmin: true, user: { roles: ['administrator'] } }
    renderAt('/settings?tab=ai-settings')
    const aiFrame = screen.getByTitle('PopCRM AI Settings')
    expect(aiFrame.getAttribute('src')).toBe('https://admin.designflow.app/ai-settings?app=popcrm&embed=1')
  })
})

describe('SettingsPage admin-only general settings', () => {
  beforeEach(() => {
    aiConfigsState.isError = false
    aiConfigsState.data = [{ id: 'c1', name: 'Routing config' }]
  })

  afterEach(() => {
    aiConfigsState.data = undefined
    aiConfigsState.isError = true
  })

  it('shows the not-customer rules panel and the Manage button to an administrator', () => {
    authState.current = { isAdmin: true, user: { roles: ['administrator'] } }
    renderAt('/settings')

    expect(screen.getByText('Not-customer rules panel')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Manage AI Settings in POP Admin Portal/i })).toBeTruthy()
  })

  it('hides the not-customer rules panel and the Manage button from a sales user', () => {
    authState.current = { isAdmin: false, user: { roles: ['sales'] } }
    renderAt('/settings')

    expect(screen.queryByText('Not-customer rules panel')).toBeNull()
    expect(screen.queryByRole('link', { name: /Manage AI Settings in POP Admin Portal/i })).toBeNull()
  })

  it('hides them when a real administrator is viewing as sales', () => {
    authState.current = { isAdmin: true, user: { roles: ['sales'] } }
    renderAt('/settings')

    expect(screen.queryByText('Not-customer rules panel')).toBeNull()
    expect(screen.queryByRole('link', { name: /Manage AI Settings in POP Admin Portal/i })).toBeNull()
  })

  it('keeps the AI model values visible read-only to a sales user', () => {
    authState.current = { isAdmin: false, user: { roles: ['sales'] } }
    renderAt('/settings')

    expect(screen.getByText('AI model configuration')).toBeTruthy()
    expect(screen.getByText('Routing config')).toBeTruthy()
    expect(screen.getAllByText('Unset')).toHaveLength(AI_MODEL_FIELDS.length)
  })
})

