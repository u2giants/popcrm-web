import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { logError } from '@/lib/errors'
import { supabase } from '@/lib/supabase'
import { refreshAfterLiveChange, refreshAfterLiveContacts, showInContactLists, type RecordType } from './cacheMap'
import { liveContactChanges, type LiveContactChange } from './contactLists'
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

/** The service closes the channel for good when a background tab's sign-in expires. */
const REOPEN_AFTER_MS = 30_000

export function useCrmRealtimeInvalidation(enabled: boolean) {
  const queryClient = useQueryClient()
  // One per kind of record: a contact save changes two tables, and must not reload the lists twice.
  const timers = useRef(new Map<RecordType, number>())

  useEffect(() => {
    if (!enabled) return

    const activeTimers = timers.current
    // The newest name of each department changed since the last refresh.
    const departmentNames = new Map<string, string>()
    const contactChanges = liveContactChanges()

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

    let active = true
    let reported = false
    let missedChanges = false
    let channel: ReturnType<typeof supabase.channel> | undefined
    let reopenTimer: number | undefined

    const open = () => {
      const opened = supabase.channel('popcrm-live-data')
      channel = opened
      for (const spec of SUBSCRIPTIONS) {
        opened.on(
          'postgres_changes',
          { event: '*', schema: spec.schema ?? 'crm', table: spec.table },
          (change: LiveContactChange) => {
            if (spec.record === 'contact') contactChanges.add(change)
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
              const contactIds = spec.record === 'contact' ? contactChanges.take() : null
              if (contactIds) refreshAfterLiveContacts(queryClient, contactIds)
              else refreshAfterLiveChange(queryClient, spec.record)
              activeTimers.delete(spec.record)
              waitingSince.delete(spec.record)
              refreshedAt.set(spec.record, performance.now())
            }, delayFor(spec))
            activeTimers.set(spec.record, next)
          },
        )
      }
      // SUBSCRIBED only means connected. This says whether database changes are being sent.
      opened.on('system', {}, (message: { extension?: string; status?: string }) => {
        if (active && message.extension === 'postgres_changes') setLive(message.status === 'ok')
      })
      void opened.subscribe((status, error) => {
        // Closing the channel ourselves is not an outage.
        if (!active) return
        if (status !== 'SUBSCRIBED') setLive(false)
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          // The client keeps retrying and says so each time: one report per outage.
          missedChanges = true
          if (reported) return
          reported = true
          logError('realtime', error ?? new Error(`Live updates stopped: ${status}`))
        } else if (status === 'SUBSCRIBED' && missedChanges) {
          // Changes made during the outage were never announced, so reload what is open.
          missedChanges = false
          reported = false
          void queryClient.invalidateQueries({ queryKey: crmKeys.all })
        } else if (status === 'CLOSED') {
          // The client does not retry this one. It has already removed the channel.
          missedChanges = true
          channel = undefined
          window.clearTimeout(reopenTimer)
          reopenTimer = window.setTimeout(() => void reopen(), REOPEN_AFTER_MS)
        }
      })
    }
    open()
    const reopen = async () => {
      // Join with a fresh sign-in, not the expired one.
      await supabase.realtime.setAuth()
      if (active) open()
    }

    return () => {
      active = false
      setLive(false)
      window.clearTimeout(reopenTimer)
      activeTimers.forEach((timer) => window.clearTimeout(timer))
      activeTimers.clear()
      // The client removes by name, so removing a closed channel could drop its successor.
      if (channel) void supabase.removeChannel(channel)
    }
  }, [enabled, queryClient])
}
