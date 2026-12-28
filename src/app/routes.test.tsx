/**
 * @vitest-environment happy-dom
 *
 * Data Admin is for administrators. /data-admin renders the page only for an
 * effective administrator; anyone else lands on Overview, and the page's chunk
 * is not loaded for them.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'

const authState = vi.hoisted(() => ({
  current: { isAdmin: false, user: undefined as { roles?: string[] } | undefined },
}))
const loads = vi.hoisted(() => ({ dataAdminModule: 0 }))

vi.mock('@/auth/auth', () => ({ useAuth: vi.fn(() => authState.current) }))
vi.mock('@/app/AppLayout', async () => {
  const { Outlet } = await import('react-router-dom')
  return { AppLayout: () => <Outlet /> }
})
vi.mock('@/features/crm/pages/OverviewPage', () => ({
  OverviewPage: () => <p>Overview page</p>,
}))
vi.mock('@/features/crm/pages/DataAdminPage', () => {
  loads.dataAdminModule += 1
  return { DataAdminPage: () => <p>Data Admin page</p> }
})

const { AppRoutes } = await import('./routes')

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppRoutes />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  authState.current = { isAdmin: false, user: undefined }
  loads.dataAdminModule = 0
})

afterEach(cleanup)

describe('Data Admin route is for administrators', () => {
  it('renders Data Admin for an administrator', async () => {
    authState.current = { isAdmin: true, user: { roles: ['administrator'] } }
    renderAt('/data-admin')

    expect(await screen.findByText('Data Admin page')).toBeTruthy()
  })

  it('sends a sales user to Overview and never loads Data Admin', async () => {
    authState.current = { isAdmin: false, user: { roles: ['sales'] } }
    renderAt('/data-admin')

    expect(await screen.findByText('Overview page')).toBeTruthy()
    expect(screen.queryByText('Data Admin page')).toBeNull()
    expect(loads.dataAdminModule).toBe(0)
  })

  it('sends a real administrator who is viewing as sales to Overview', async () => {
    authState.current = { isAdmin: true, user: { roles: ['sales'] } }
    renderAt('/data-admin')

    expect(await screen.findByText('Overview page')).toBeTruthy()
    expect(screen.queryByText('Data Admin page')).toBeNull()
  })
})
