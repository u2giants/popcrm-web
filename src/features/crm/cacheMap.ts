/**
 * Which lists show which kind of record (issue #103).
 *
 * The one statement of what goes out of date after a change. A list belongs
 * under every record it shows, even if it shows only that record's name.
 */
import type { QueryClient } from '@tanstack/react-query'
import { crmFamilies, crmKeys, type QueryFamily } from './queryKeys'

export type RecordType =
  | 'customer'
  | 'contact'
  | 'department'
  | 'opportunity'
  | 'email'
  | 'meeting'
  | 'note'
  | 'task'
  | 'approval'
  | 'ignoreRule'
  | 'ingestedDomain'
  | 'aiConfig'
  | 'defunctContact'

// Thousands of contacts, about ten requests for the full list.
const FULL_CONTACT_LISTS: readonly QueryFamily[] = ['allContacts', 'contactSegment']
const CONTACT_LISTS: readonly QueryFamily[] = [...FULL_CONTACT_LISTS, 'ingestedContacts', 'contactsByDomain']

export const AFFECTED_BY: Record<RecordType, readonly QueryFamily[]> = {
  customer: [
    'retailers', 'customerSegment', 'customerSegmentCounts', 'customerCounts', 'customerBrands', 'customerPicker',
    'ingestedDomains', ...CONTACT_LISTS, 'contactSegmentCounts', 'departments', 'opportunities', 'emails', 'emailsFor',
    'meetings', 'notes', 'tasks', 'overviewCounts', 'overviewRecentMeetings', 'commandSearch',
  ],
  contact: [
    ...CONTACT_LISTS, 'contactSegmentCounts', 'customerCounts', 'departments', 'opportunities',
    'meetings', 'notes', 'tasks', 'overviewCounts', 'commandSearch',
  ],
  department: ['departments', ...CONTACT_LISTS, 'opportunities', 'emails', 'emailsFor', 'meetings', 'notes', 'tasks'],
  opportunity: [
    'opportunities', 'customerCounts', 'emails', 'emailsFor', 'notes', 'tasks', 'approvals',
    'overviewCounts', 'overviewPipeline', 'overviewPendingApprovals', 'commandSearch',
  ],
  // Not commandSearch: a filed email keeps its subject and sender, and incoming
  // mail would repeat four searches each time while the search box is open.
  email: ['emails', 'emailsFor', 'emailStageCounts', 'overviewEmailCounts', 'overviewEmailVolume', 'overviewRecentUnrouted'],
  meeting: ['meetings', 'overviewCounts', 'overviewRecentMeetings'],
  note: ['notes'],
  task: ['tasks', 'overviewCounts'],
  approval: ['approvals', 'overviewCounts', 'overviewPendingApprovals'],
  ignoreRule: ['ignoreRules'],
  ingestedDomain: ['ingestedDomains', 'customerSegmentCounts'],
  aiConfig: ['aiConfigs'],
  defunctContact: ['defunctContacts'],
}

/** Lists no record change refreshes, and why. */
export const NOT_REFRESHED: Partial<Record<QueryFamily, string>> = {
  fireflies: 'A health check of an outside service, on its own timer.',
  customerMergePreviews: 'Never kept in the cache, and holds a one-use token for the merge being confirmed.',
}

/**
 * Lists marked old but not downloaded at once: they show only a name from this
 * record, and are too large to reload for that. They load when next opened or
 * when the window is next focused.
 */
export const LOAD_WHEN_NEXT_OPENED: Partial<Record<RecordType, readonly QueryFamily[]>> = {
  customer: FULL_CONTACT_LISTS,
  department: FULL_CONTACT_LISTS,
}

/**
 * Refresh every list that shows these kinds of record, each list once. Lists on
 * screen reload now; the rest load when next opened.
 */
export function refreshAfter(queryClient: QueryClient, ...types: RecordType[]): void {
  const reloadNow = new Map<QueryFamily, boolean>()
  for (const type of types) {
    for (const family of AFFECTED_BY[type]) {
      const canWait = LOAD_WHEN_NEXT_OPENED[type]?.includes(family) ?? false
      reloadNow.set(family, reloadNow.get(family) || !canWait)
    }
  }
  for (const [family, now] of reloadNow) {
    void queryClient.invalidateQueries({ queryKey: crmFamilies[family], ...(now ? {} : { refetchType: 'none' as const }) })
  }
}

/** For changes that move links across most records: merges, imports, and adding or archiving a customer. */
export function refreshEverything(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: crmKeys.all })
}
