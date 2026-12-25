/**
 * @vitest-environment happy-dom
 *
 * Provider-level auth tests. `refreshGate.test.ts` proves the ordering rules in
 * isolation; these prove the provider actually wires them up — the class of bug
 * a pure-helper test cannot see, such as a disposed gate surviving StrictMode's
 * mount / unmount / remount and leaving every refresh rejected.
 */
import { StrictMode, useEffect } from 'react'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { itemAt } from '@/test/itemAt'

type AuthCallback = (event: string, session: { user: { id: string } } | null) => void

let currentSession: { user: { id: string; email: string } } | null = null
let authCallback: AuthCallback = () => {}
let profileResolvers: Array<(value: { data: unknown; error: unknown }) => void> = []
let profileMode: 'immediate' | 'deferred' | 'fail' = 'immediate'

const signOut = vi.fn<() => Promise<{ error: unknown }>>(() => Promise.resolve({ error: null }))

let profileRoles: string[] = ['sales']
// The sign-in the returned profile belongs to. Real accounts never share one
// value between the profile id and the sign-in id, so neither may these tests.
let profileAuthUserId = 'user-a'

const rpc = vi.fn(() => {
  if (profileMode === 'immediate') {
    return Promise.resolve({
      data: { id: 'profile-a', auth_user_id: profileAuthUserId, email: 'a@popcre.com', display_name: 'User A', avatar_url: null, roles: profileRoles, crm_access: true },
      error: null,
    })
  }
  if (profileMode === 'fail') {
    return Promise.resolve({ data: null, error: { message: 'network blip' } })
  }
  return new Promise<{ data: unknown; error: unknown }>((resolve) => profileResolvers.push(resolve))
})

vi.mock('@/lib/supabase', () => ({
  signInWithMicrosoft: vi.fn(),
  supabase: {
    auth: {
      getSession: () => Promise.resolve({ data: { session: currentSession } }),
      onAuthStateChange: (cb: AuthCallback) => {
        authCallback = cb
        return { data: { subscription: { unsubscribe: vi.fn() } } }
      },
      signOut: () => signOut(),
    },
    schema: () => ({ rpc }),
  },
}))

vi.mock('@/lib/report')

const { AuthProvider, useAuth } = await import('./auth')
const { PersonData } = await import('./PersonData')
const { reportError } = await import('@/lib/report')

function Probe() {
  const { user, loading, isAdmin } = useAuth()
  if (loading) return <p>loading</p>
  return (
    <>
      <p>user:{user ? user.id : 'none'}</p>
      <p>admin:{isAdmin ? 'yes' : 'no'}</p>
    </>
  )
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

/** Signs an administrator in with a working lookup, on fake timers. */
async function renderAdministrator() {
  vi.useFakeTimers()
  profileRoles = ['administrator']
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  )
  await advance(0)
  expect(screen.getByText('admin:yes')).toBeTruthy()
}

async function fireAuth(event: string, userId: string | null) {
  currentSession = userId ? { user: { id: userId, email: `${userId}@popcre.com` } } : null
  await act(async () => {
    authCallback(event, currentSession)
    await vi.advanceTimersByTimeAsync(0)
  })
}

beforeEach(() => {
  currentSession = { user: { id: 'user-a', email: 'a@popcre.com' } }
  profileResolvers = []
  profileMode = 'immediate'
  profileRoles = ['sales']
  profileAuthUserId = 'user-a'
  rpc.mockClear()
  vi.mocked(reportError).mockClear()
  sessionStorage.clear()
})

describe('AuthProvider', () => {
  it('renders the signed-in user under StrictMode, which mounts, unmounts and remounts', async () => {
    render(
      <StrictMode>
        <AuthProvider>
          <Probe />
        </AuthProvider>
      </StrictMode>,
    )

    // The regression this guards: the first simulated unmount disposed the
    // refresh gate, and because the ref survives the remount every later
    // refresh was rejected and this stayed on "user:none" forever.
    await waitFor(() => expect(screen.getByText('user:profile-a')).toBeTruthy())
  })

  it('does not restore the signed-out user when a slow profile response lands after sign-out', async () => {
    profileMode = 'deferred'
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )

    await waitFor(() => expect(profileResolvers.length).toBe(1))

    // Sign out while that profile call is still in flight. The initial refresh
    // has not resolved yet, so the provider is still in its loading state.
    currentSession = null
    authCallback('SIGNED_OUT', null)
    expect(screen.getByText('loading')).toBeTruthy()

    // The stale response now arrives, carrying the signed-out user's profile.
    itemAt(profileResolvers, 0)({
      data: { id: 'profile-a', auth_user_id: 'user-a', email: 'a@popcre.com', display_name: 'User A', avatar_url: null, roles: ['sales'], crm_access: true },
      error: null,
    })

    // It must be discarded: the app stays signed out.
    await waitFor(() => expect(screen.getByText('user:none')).toBeTruthy())
  })

  it('keeps a held profile and admin role when a token-refresh profile lookup fails once (#42)', async () => {
    await renderAdministrator()

    // The automatic token refresh hits a failing profile lookup.
    profileMode = 'fail'
    await fireAuth('TOKEN_REFRESHED', 'user-a')
    expect(rpc).toHaveBeenCalledTimes(2)
    expect(screen.getByText('admin:yes')).toBeTruthy()
    expect(screen.getByText('user:profile-a')).toBeTruthy()

    // The delayed retry asks again and applies the new answer.
    profileMode = 'immediate'
    profileRoles = ['sales']
    await advance(2000)
    expect(rpc).toHaveBeenCalledTimes(3)
    expect(screen.getByText('admin:no')).toBeTruthy()
    expect(screen.getByText('user:profile-a')).toBeTruthy()
  })

  it('keeps "view as user" running through one failed lookup', async () => {
    sessionStorage.setItem('popcrm_impersonate', JSON.stringify({ id: 'profile-viewed', roles: ['sales'] }))
    await renderAdministrator()
    expect(screen.getByText('user:profile-viewed')).toBeTruthy()

    profileMode = 'fail'
    await fireAuth('TOKEN_REFRESHED', 'user-a')
    expect(screen.getByText('user:profile-viewed')).toBeTruthy()
    expect(sessionStorage.getItem('popcrm_impersonate')).not.toBeNull()
  })

  it("never keeps the previous person's roles", async () => {
    await renderAdministrator()

    profileMode = 'fail'
    await fireAuth('SIGNED_IN', 'user-b')
    expect(screen.getByText('user:user-b')).toBeTruthy()
    expect(screen.getByText('admin:no')).toBeTruthy()

    // Nor does the first person get the profile back without a fresh lookup.
    await fireAuth('SIGNED_IN', 'user-a')
    expect(screen.getByText('user:user-a')).toBeTruthy()
    expect(screen.getByText('admin:no')).toBeTruthy()
  })

  it('does not restore a profile after sign-out', async () => {
    await renderAdministrator()

    await fireAuth('SIGNED_OUT', null)
    expect(screen.getByText('user:none')).toBeTruthy()

    profileMode = 'fail'
    await fireAuth('SIGNED_IN', 'user-a')
    expect(screen.getByText('user:user-a')).toBeTruthy()
    expect(screen.getByText('admin:no')).toBeTruthy()
  })

  it('rejects a profile for another sign-in', async () => {
    vi.useFakeTimers()
    profileRoles = ['administrator']
    profileAuthUserId = 'user-b'
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )
    await advance(0)
    expect(screen.getByText('user:user-a')).toBeTruthy()
    expect(screen.getByText('admin:no')).toBeTruthy()
  })

  it('tells the maintainers when the profile check fails (#138)', async () => {
    await renderAdministrator()
    expect(reportError).not.toHaveBeenCalled()

    profileMode = 'fail'
    await fireAuth('TOKEN_REFRESHED', 'user-a')
    expect(reportError).toHaveBeenCalledWith('auth.profile', { message: 'network blip' })
  })

  it('schedules one retry at a time', async () => {
    await renderAdministrator()

    // Two failures close together share one retry.
    profileMode = 'fail'
    await fireAuth('TOKEN_REFRESHED', 'user-a')
    await fireAuth('USER_UPDATED', 'user-a')
    expect(rpc).toHaveBeenCalledTimes(3)
    await advance(2000)
    expect(rpc).toHaveBeenCalledTimes(4)

    // A retry that fails too does not start another: an outage cannot spin.
    await advance(60_000)
    expect(rpc).toHaveBeenCalledTimes(4)
    expect(screen.getByText('admin:yes')).toBeTruthy()

    // The next auth event gets its own retry.
    await fireAuth('TOKEN_REFRESHED', 'user-a')
    await advance(2000)
    expect(rpc).toHaveBeenCalledTimes(6)
  })

  it('degrades to the auth identity only when the first profile lookup fails (#42)', async () => {
    profileMode = 'fail'
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )
    await waitFor(() => expect(screen.getByText('user:user-a')).toBeTruthy())
    expect(screen.getByText('admin:no')).toBeTruthy()
  })
})

describe('loaded data when the signed-in person changes (#139)', () => {
  let queryClient: QueryClient
  let auth: ReturnType<typeof useAuth>
  let rowsFor: string
  let answer: ((rows: string) => void) | null
  const load = vi.fn(() => Promise.resolve(rowsFor))

  function List() {
    const { data } = useQuery({ queryKey: ['crm', 'list'], queryFn: load, staleTime: Infinity })
    return <p>rows:{data ?? 'loading'}</p>
  }

  function Screen() {
    const current = useAuth()
    useEffect(() => {
      auth = current
    }, [current])
    return current.user ? <List /> : <p>signed out</p>
  }

  async function renderSignedIn() {
    vi.useFakeTimers()
    render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <PersonData>
              <Screen />
            </PersonData>
          </AuthProvider>
        </QueryClientProvider>
      </StrictMode>,
    )
    await advance(0)
    await advance(10)
  }

  /** An auth event, then time for the query store to tell the screen. */
  async function change(event: string, userId: string | null) {
    await fireAuth(event, userId)
    await advance(10)
  }

  const stored = () => queryClient.getQueryCache().getAll()

  beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: 600_000, retry: false } } })
    rowsFor = 'first'
    answer = null
    load.mockReset()
    load.mockImplementation(() => Promise.resolve(rowsFor))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    queryClient.clear()
  })

  it('clears loaded data on sign-out', async () => {
    await renderSignedIn()
    expect(screen.getByText('rows:first')).toBeTruthy()

    await act(async () => {
      currentSession = null
      await auth.logout()
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(screen.getByText('signed out')).toBeTruthy()
    expect(stored()).toEqual([])

    // The next person starts from a fresh load.
    rowsFor = 'second'
    profileAuthUserId = 'user-b'
    await change('SIGNED_IN', 'user-b')
    expect(screen.getByText('rows:second')).toBeTruthy()
  })

  it('clears loaded data on a sign-out in another tab', async () => {
    await renderSignedIn()
    await change('SIGNED_OUT', null)
    expect(screen.getByText('signed out')).toBeTruthy()
    expect(stored()).toEqual([])
  })

  it('reloads an open screen when another person signs in without a sign-out', async () => {
    await renderSignedIn()
    rowsFor = 'second'
    profileAuthUserId = 'user-b'
    await change('SIGNED_IN', 'user-b')
    expect(screen.getByText('rows:second')).toBeTruthy()
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('keeps loaded data on a token refresh', async () => {
    await renderSignedIn()
    await change('TOKEN_REFRESHED', 'user-a')
    expect(screen.getByText('rows:first')).toBeTruthy()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('keeps loaded data through failed profile checks for the same person', async () => {
    // The first check fails, so the person starts on the sign-in id alone.
    profileMode = 'fail'
    await renderSignedIn()
    expect(auth.user?.id).toBe('user-a')
    expect(screen.getByText('rows:first')).toBeTruthy()

    // The next check works: a different user id, the same person.
    profileMode = 'immediate'
    await change('TOKEN_REFRESHED', 'user-a')
    expect(auth.user?.id).toBe('profile-a')

    profileMode = 'fail'
    await change('TOKEN_REFRESHED', 'user-a')
    await advance(2000)
    expect(screen.getByText('rows:first')).toBeTruthy()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('keeps loaded data when "view as user" starts and stops', async () => {
    profileRoles = ['administrator']
    await renderSignedIn()
    const viewed = { id: 'profile-viewed', display_name: 'Viewed', email: null, avatar_url: null, roles: ['sales'] }
    await act(async () => auth.startImpersonation(viewed as unknown as Parameters<typeof auth.startImpersonation>[0]))
    expect(auth.user?.id).toBe('profile-viewed')
    await act(async () => auth.stopImpersonation())
    expect(screen.getByText('rows:first')).toBeTruthy()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('a late answer does not refill the store', async () => {
    load.mockImplementation(() => new Promise<string>((resolve) => { answer = resolve }))
    await renderSignedIn()
    expect(screen.getByText('rows:loading')).toBeTruthy()

    await change('SIGNED_OUT', null)
    await act(async () => {
      answer?.('first')
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(stored()).toEqual([])
  })

  it('sign-out passes on the failure Supabase returns, with the screen already cleared', async () => {
    await renderSignedIn()
    const outage = { name: 'AuthRetryableFetchError', status: 503 }
    signOut.mockResolvedValueOnce({ error: outage })
    let failure: unknown = null
    await act(async () => {
      await auth.logout().catch((error: unknown) => { failure = error })
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(failure).toBe(outage)
    expect(screen.getByText('signed out')).toBeTruthy()
  })

  it('sign-out completes when storage is blocked', async () => {
    await renderSignedIn()
    vi.stubGlobal('sessionStorage', {
      getItem: () => null,
      setItem: () => { throw new DOMException('blocked', 'SecurityError') },
      removeItem: () => { throw new DOMException('blocked', 'SecurityError') },
      clear: () => {},
    })
    try {
      let failure: unknown = null
      await act(async () => {
        currentSession = null
        await auth.logout().catch((error: unknown) => { failure = error })
        await vi.advanceTimersByTimeAsync(0)
      })
      expect(screen.getByText('signed out')).toBeTruthy()
      expect(failure).toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
