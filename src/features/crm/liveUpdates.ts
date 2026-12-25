/**
 * Whether live email changes are arriving, and how often Email Routing polls
 * because of it (issue #124). Written by realtime.ts, read by queries.ts.
 */
import { useSyncExternalStore } from 'react'

/** While live changes cannot be relied on. */
export const POLL_MS = 45_000
/** The safety net while they arrive. Never longer than 5 minutes (locked in #124). */
export const LIVE_POLL_MS = 5 * 60_000
/** A list loaded this soon after live changes began may have been read before they did. */
const SETTLE_MS = 30_000

let liveSince: number | null = null
const listeners = new Set<() => void>()

export function setLive(live: boolean): void {
  const next = live ? (liveSince ?? Date.now()) : null
  if (next === liveSince) return
  liveSince = next
  listeners.forEach((listener) => listener())
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** For `refetchInterval`. The screen redraws when the state changes, which restarts the timer. */
export function useLivePollInterval() {
  const since = useSyncExternalStore(subscribe, () => liveSince)
  return (query: { state: { dataUpdatedAt: number } }) =>
    since !== null && query.state.dataUpdatedAt > since + SETTLE_MS ? LIVE_POLL_MS : POLL_MS
}
