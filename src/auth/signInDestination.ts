const destinationKey = 'popcrm:sign-in-destination'

export function rememberSignInDestination() {
  try {
    sessionStorage.setItem(destinationKey, window.location.href)
  } catch {
    // Microsoft sign-in still works when browser storage is unavailable.
  }
}

export function takeSignInDestination() {
  try {
    const savedUrl = sessionStorage.getItem(destinationKey)
    sessionStorage.removeItem(destinationKey)
    if (!savedUrl) return null

    const { origin, pathname, search, hash } = new URL(savedUrl)
    if (origin !== window.location.origin || pathname.startsWith('//')) return null

    return { pathname, search, hash }
  } catch {
    return null
  }
}
