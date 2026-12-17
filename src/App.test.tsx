/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BrowserRouter, useLocation } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import App from './App'

const auth = vi.hoisted(() => {
  let signedIn = false
  return {
    finishSignIn: () => { signedIn = true },
    reset: () => { signedIn = false },
    session: () => signedIn ? { user: { id: 'crm-user' } } : null,
    signInWithMicrosoft: vi.fn(() => Promise.resolve({ error: null })),
  }
})

vi.mock('@/lib/supabase', () => ({
  signInWithMicrosoft: auth.signInWithMicrosoft,
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: auth.session() } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
    schema: () => ({
      rpc: async () => ({ data: { id: 'crm-user', roles: ['sales'], crm_access: true }, error: null }),
    }),
  },
}))
vi.mock('@/features/crm/realtime', () => ({ useCrmRealtimeInvalidation: vi.fn() }))
vi.mock('@/app/routes', () => ({
  AppRoutes() {
    const { pathname, search, hash } = useLocation()
    return <main>{pathname}{search}{hash}</main>
  },
}))

afterEach(() => {
  cleanup()
  auth.reset()
  auth.signInWithMicrosoft.mockClear()
  sessionStorage.clear()
  window.history.replaceState(null, '', '/')
})

it('returns from Microsoft sign-in to the full CRM link, once', async () => {
  const destination = '/pipeline?opportunity=123#details'
  window.history.replaceState(null, '', destination)
  const beforeSignIn = render(<BrowserRouter><App /></BrowserRouter>)
  fireEvent.click(await screen.findByRole('button', { name: 'Continue with Microsoft' }))
  expect(auth.signInWithMicrosoft).toHaveBeenCalledOnce()
  beforeSignIn.unmount()

  window.history.replaceState(null, '', '/')
  auth.finishSignIn()
  const afterSignIn = render(<BrowserRouter><App /></BrowserRouter>)
  expect(await screen.findByText(destination)).toBeTruthy()
  expect(window.location.pathname + window.location.search + window.location.hash).toBe(destination)
  afterSignIn.unmount()

  window.history.replaceState(null, '', '/')
  render(<BrowserRouter><App /></BrowserRouter>)
  expect(await screen.findByText('/')).toBeTruthy()
})
