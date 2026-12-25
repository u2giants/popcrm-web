// Which Supabase key a browser may hold (#127). Used when the app starts and by
// vite.config.ts, so a server key stops the build before it can be published.
// Error text never contains the key.

function jwtRole(key: string): string | undefined {
  const payload = key.split('.')[1]
  if (!key.startsWith('eyJ') || !payload) return undefined
  try {
    const claims = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { role?: string }
    return claims.role
  } catch {
    return undefined
  }
}

/** Throws when `key` is a server key: `sb_secret_…`, or an old-style key for any role but `anon`. */
export function assertBrowserKey(name: string, key: string): void {
  const role = jwtRole(key.trim())
  if (key.trim().startsWith('sb_secret_') || (role !== undefined && role !== 'anon')) {
    throw new Error(
      `${name} holds a Supabase server key, which must never reach a browser. Use the publishable key.`,
    )
  }
}
