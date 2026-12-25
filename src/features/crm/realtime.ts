import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { logError } from '@/lib/errors'
import { supabase } from '@/lib/supabase'
import { refreshAfterLiveChange, showInContactLists, type RecordType } from './cacheMap'
import { setLive } from './liveUpdates'
import { crmKeys } from './queryKeys'

type SubscriptionSpec = {
  schema?: string
  table: string
  record: RecordType
  debounceMs: number
  /** Refresh at most this often, and never hold a change longer than this. */
  everyMs?: number
}

const SUBSCRIPTIONS: SubscriptionSpec[] = [
  { table: 'email_message', record: 'email', debounceMs: 1_250, everyMs: 10_000 },
  { table: 'task', record: 'task', debounceMs: 750 },
  { table: 'note', record: 'note', debounceMs: 750 },
  { table: 'meeting_note', record: 'meeting', debounceMs: 750 },
  { table: 'opportunity', record: 'opportunity', debounceMs: 1_000 },
  { table: 'department', record: 'department', debounceMs: 1_000 },
  { table: 'ingested_domain', record: 'ingestedDomain', debounceMs: 1_250 },
  { schema: 'core', table: 'contact', record: 'contact', debounceMs: 1_250 },
  { schema: 'core', table: 'contact_company', record: 'contact', debounceMs: 1_250 },
]

export function useCrmRealtimeInvalidation(enabled: boolean) {
  const queryClient = useQueryClient()
  // One per kind of record: a contact save changes two tables, and must not reload the lists twice.
  const timers = useRef(new Map<RecordType, number>())

  useEffect(() => {
    if (!enabled) return

    const activeTimers = timers.current
    const channel = supabase.channel('popcrm-live-data')

    // The newest name of each department changed since the last refresh.
    const departmentNames = new Map<string, string>()

    // For records with `everyMs`: the oldest change still waiting, and the last refresh.
    const waitingSince = new Map<RecordType, number>()
    const refreshedAt = new Map<RecordType, number>()
    const delayFor = ({ record, debounceMs, everyMs }: SubscriptionSpec) => {
      if (!everyMs) return debounceMs
      const now = performance.now()
      const first = waitingSince.get(record) ?? now
      waitingSince.set(record, first)
      const last = refreshedAt.get(record) ?? -Infinity
      return Math.max(0, last + everyMs - now, Math.min(debounceMs, first + everyMs - now))
    }

    for (const spec of SUBSCRIPTIONS) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: spec.schema ?? 'crm', table: spec.table },
        (change: { new: object }) => {
          if (spec.record === 'department') {
            const { id, name } = change.new as { id?: unknown; name?: unknown }
            if (typeof id === 'string' && typeof name === 'string') departmentNames.set(id, name)
          }
          const previous = activeTimers.get(spec.record)
          if (previous) window.clearTimeout(previous)
          const next = window.setTimeout(() => {
            if (spec.record === 'department') {
              departmentNames.forEach((name, id) => showInContactLists(queryClient, 'department', id, { name }))
              departmentNames.clear()
            }
            refreshAfterLiveChange(queryClient, spec.record)
            activeTimers.delete(spec.record)
            waitingSince.delete(spec.record)
            refreshedAt.set(spec.record, performance.now())
          }, delayFor(spec))
          activeTimers.set(spec.record, next)
        },
      )
    }

    let active = true
    let interrupted = false
    // SUBSCRIBED only means connected. This says whether database changes are being sent.
    channel.on('system', {}, (message: { extension?: string; status?: string }) => {
      if (active && message.extension === 'postgres_changes') setLive(message.status === 'ok')
    })
    void channel.subscribe((status, error) => {
      // Closing the channel ourselves is not an outage.
      if (!active) return
      if (status !== 'SUBSCRIBED') setLive(false)
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        // The client keeps retrying and says so each time: one report per outage.
        if (interrupted) return
        interrupted = true
        logError('realtime', error ?? new Error(`Live updates stopped: ${status}`))
      } else if (status === 'SUBSCRIBED' && interrupted) {
        // Changes made during the outage were never announced, so reload what is open.
        interrupted = false
        void queryClient.invalidateQueries({ queryKey: crmKeys.all })
      }
    })

    return () => {
      active = false
      setLive(false)
      activeTimers.forEach((timer) => window.clearTimeout(timer))
      activeTimers.clear()
      void supabase.removeChannel(channel)
    }
  }, [enabled, queryClient])
}
