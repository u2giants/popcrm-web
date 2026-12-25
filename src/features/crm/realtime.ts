import { useEffect, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { logError } from '@/lib/errors'
import { supabase } from '@/lib/supabase'
import { crmKeys } from './queries'

type SubscriptionSpec = {
  schema?: string
  table: string
  debounceMs: number
  invalidate: readonly (readonly unknown[])[]
}

const SUBSCRIPTIONS: SubscriptionSpec[] = [
  { table: 'email_message', debounceMs: 1_250, invalidate: [[...crmKeys.all, 'emails'], crmKeys.stats()] },
  { table: 'task', debounceMs: 750, invalidate: [[...crmKeys.all, 'tasks'], crmKeys.stats()] },
  { table: 'note', debounceMs: 750, invalidate: [[...crmKeys.all, 'notes'], crmKeys.stats()] },
  { table: 'meeting_note', debounceMs: 750, invalidate: [[...crmKeys.all, 'meetings'], crmKeys.stats()] },
  { table: 'opportunity', debounceMs: 1_000, invalidate: [[...crmKeys.all, 'opportunities'], crmKeys.stats()] },
  { table: 'department', debounceMs: 1_000, invalidate: [[...crmKeys.all, 'departments']] },
  {
    table: 'ingested_domain',
    debounceMs: 1_250,
    invalidate: [[...crmKeys.all, 'ingestedDomains'], crmKeys.ingestedDomainCount(), crmKeys.customerSegmentCounts()],
  },
  {
    schema: 'core',
    table: 'contact',
    debounceMs: 1_250,
    invalidate: [
      [...crmKeys.all, 'contactSegment'],
      [...crmKeys.all, 'allContacts'],
      [...crmKeys.all, 'ingestedContacts'],
      [...crmKeys.all, 'buyers'],
      crmKeys.contactSegmentCounts(),
      crmKeys.stats(),
    ],
  },
  {
    schema: 'core',
    table: 'contact_company',
    debounceMs: 1_250,
    invalidate: [
      [...crmKeys.all, 'contactSegment'],
      [...crmKeys.all, 'allContacts'],
      [...crmKeys.all, 'ingestedContacts'],
      [...crmKeys.all, 'buyers'],
      crmKeys.contactSegmentCounts(),
      crmKeys.stats(),
    ],
  },
]

export function useCrmRealtimeInvalidation(enabled: boolean) {
  const queryClient = useQueryClient()
  const timers = useRef(new Map<string, number>())

  useEffect(() => {
    if (!enabled) return

    const activeTimers = timers.current
    const channel = supabase.channel('popcrm-live-data')

    for (const spec of SUBSCRIPTIONS) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: spec.schema ?? 'crm', table: spec.table },
        () => {
          const previous = activeTimers.get(spec.table)
          if (previous) window.clearTimeout(previous)
          const next = window.setTimeout(() => {
            for (const key of spec.invalidate) {
              void queryClient.invalidateQueries({ queryKey: key })
            }
            activeTimers.delete(spec.table)
          }, spec.debounceMs)
          activeTimers.set(spec.table, next)
        },
      )
    }

    let active = true
    let interrupted = false
    void channel.subscribe((status, error) => {
      // Closing the channel ourselves is not an outage.
      if (!active) return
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
      activeTimers.forEach((timer) => window.clearTimeout(timer))
      activeTimers.clear()
      void supabase.removeChannel(channel)
    }
  }, [enabled, queryClient])
}
