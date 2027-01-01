/**
 * Which lists show which kind of record (issue #103).
 *
 * The one statement of what goes out of date after a change. A list belongs
 * under every record it shows, even if it shows only that record's name.
 */
import type { QueryClient } from '@tanstack/react-query'
import type { CrmContact } from '@/lib/types'
import { refreshContacts } from './contactLists'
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
    'customers', 'customerSegment', 'customerSegmentCounts', 'customerCounts', 'customerBrands', 'customerPicker',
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
  email: ['emails', 'emailsFor', 'emailStageCounts', 'emailSuggestions', 'overviewEmailCounts', 'overviewEmailVolume', 'overviewRecentUnrouted'],
  meeting: ['meetings', 'unsureMeetings', 'overviewCounts', 'overviewRecentMeetings'],
  note: ['notes'],
  task: ['tasks', 'overviewCounts'],
  approval: ['approvals', 'overviewCounts', 'overviewPendingApprovals'],
  ignoreRule: ['ignoreRules'],
  ingestedDomain: ['ingestedDomains', 'customerSegmentCounts'],
  aiConfig: ['aiConfigs'],
  // Only this list: contact rows and counts do not carry the mark. The Contacts
  // page and the contact panel look it up here by contact id.
  defunctContact: ['defunctContacts'],
}

/** Lists no record change refreshes, and why. */
export const NOT_REFRESHED: Partial<Record<QueryFamily, string>> = {
  fireflies: 'A health check of an outside service, on its own timer.',
  customerMergePreviews: 'Never kept in the cache, and holds a one-use token for the merge being confirmed.',
}

/**
 * Lists marked old but not downloaded at once: they show only a few values from
 * this record, and are too large to reload for that. `showInContactLists` puts
 * the new values in; the lists load when next opened or the window is focused.
 */
export const LOAD_WHEN_NEXT_OPENED: Partial<Record<RecordType, readonly QueryFamily[]>> = {
  customer: FULL_CONTACT_LISTS,
  department: FULL_CONTACT_LISTS,
}

/**
 * Lists that also wait when the change was announced by realtime. Contact sync
 * announces many contacts at once to every open browser, so only the contact
 * lists and counts refresh then.
 */
export const WAIT_AFTER_LIVE_CHANGE: Partial<Record<RecordType, readonly QueryFamily[]>> = {
  contact: [
    'contactsByDomain', 'customerCounts', 'departments', 'opportunities', 'meetings', 'notes', 'tasks', 'commandSearch',
  ],
}

/**
 * Refresh every list that shows these kinds of record, each list once. Lists on
 * screen reload now; the rest load when next opened.
 */
export function refreshAfter(queryClient: QueryClient, ...types: RecordType[]): void {
  refresh(queryClient, types, [LOAD_WHEN_NEXT_OPENED])
}

/** The same, for one kind of record changed by anyone, as announced by realtime. */
export function refreshAfterLiveChange(queryClient: QueryClient, type: RecordType): void {
  refresh(queryClient, [type], [LOAD_WHEN_NEXT_OPENED, WAIT_AFTER_LIVE_CHANGE])
}

/**
 * After a change to these contacts only: the full contact lists read them by id
 * instead of loading again (issue #105). Every other list refreshes as usual.
 */
export function refreshAfterContacts(queryClient: QueryClient, ids: string[]): void {
  refresh(queryClient, ['contact'], [LOAD_WHEN_NEXT_OPENED], ids)
}

/** The same, for contacts changed by anyone, as announced by realtime. */
export function refreshAfterLiveContacts(queryClient: QueryClient, ids: string[]): void {
  refresh(queryClient, ['contact'], [LOAD_WHEN_NEXT_OPENED, WAIT_AFTER_LIVE_CHANGE], ids)
}

/** `contactIds`, when given, are all the contacts that changed. */
function refresh(
  queryClient: QueryClient,
  types: RecordType[],
  waiting: (typeof LOAD_WHEN_NEXT_OPENED)[],
  contactIds?: string[],
): void {
  const reloadNow = new Map<QueryFamily, boolean>()
  for (const type of types) {
    for (const family of AFFECTED_BY[type]) {
      if (contactIds && FULL_CONTACT_LISTS.includes(family)) continue
      const canWait = waiting.some((lists) => lists[type]?.includes(family))
      reloadNow.set(family, reloadNow.get(family) || !canWait)
    }
  }
  if (runningBatches > 0) {
    const held = heldRefreshes.get(queryClient) ?? { lists: new Map<QueryFamily, boolean>(), contactIds: new Set<string>() }
    for (const [family, now] of reloadNow) held.lists.set(family, held.lists.get(family) || now)
    contactIds?.forEach((id) => held.contactIds.add(id))
    heldRefreshes.set(queryClient, held)
    sendTimer ??= setTimeout(sendHeld, LONGEST_HOLD_MS)
    return
  }
  send(queryClient, reloadNow, contactIds)
}

/** `true` reloads the list now if it is on screen; `false` only marks it old. */
function send(queryClient: QueryClient, lists: Map<QueryFamily, boolean>, contactIds: Iterable<string> = []): void {
  for (const [family, now] of lists) {
    void queryClient.invalidateQueries({ queryKey: crmFamilies[family], ...(now ? {} : { refetchType: 'none' as const }) })
  }
  // Not needed when the full lists load anyway.
  if (!FULL_CONTACT_LISTS.every((family) => lists.get(family))) void refreshContacts(queryClient, contactIds)
}

let runningBatches = 0
const heldRefreshes = new Map<QueryClient, { lists: Map<QueryFamily, boolean>; contactIds: Set<string> }>()
/** Saves have no time limit, so one that never returns must not leave every list old. */
const LONGEST_HOLD_MS = 30_000
let sendTimer: ReturnType<typeof setTimeout> | undefined

function sendHeld(): void {
  clearTimeout(sendTimer)
  sendTimer = undefined
  const held = [...heldRefreshes]
  heldRefreshes.clear()
  for (const [queryClient, { lists, contactIds }] of held) send(queryClient, lists, contactIds)
}

/**
 * Run a job that saves many records, and refresh each affected list once when
 * it ends, even if it fails (issue #119). While any batch runs, every
 * `refreshAfter` and `refreshAfterLiveChange` waits for the last one to end, or
 * 30 seconds if that comes first. `refreshEverything` never waits.
 */
export async function runBatch<R>(job: () => Promise<R>): Promise<R> {
  runningBatches++
  try {
    return await job()
  } finally {
    if (--runningBatches === 0) sendHeld()
  }
}

// What a contact row holds of its customer and its department.
const SHOWN_ON_CONTACTS = {
  customer: { link: 'retailer', fields: ['name', 'display_name', 'customer_status', 'domain'] },
  department: { link: 'department', fields: ['name'] },
} as const

/**
 * Put a customer's or department's saved values into the loaded full contact
 * lists, with no request. Call it once the save is confirmed and before
 * `refreshAfter`, because writing to a list also marks it up to date. A missing
 * or null value means the save left that field alone.
 */
export function showInContactLists(
  queryClient: QueryClient,
  type: keyof typeof SHOWN_ON_CONTACTS,
  id: string,
  saved: object,
): void {
  const { link, fields } = SHOWN_ON_CONTACTS[type]
  const values = Object.entries(saved).filter(([field, value]) => (fields as readonly string[]).includes(field) && value != null)
  if (!values.length) return

  const update = (contact: CrmContact): CrmContact => {
    const shown = contact[link] as Record<string, unknown> | string | null | undefined
    if (!shown || typeof shown !== 'object' || shown.id !== id) return contact
    if (values.every(([field, value]) => shown[field] === value)) return contact
    return { ...contact, [link]: { ...shown, ...Object.fromEntries(values) } }
  }
  for (const family of FULL_CONTACT_LISTS) {
    for (const [key, rows] of queryClient.getQueriesData<CrmContact[]>({ queryKey: crmFamilies[family] })) {
      const updated = rows?.map(update)
      if (updated?.some((row, i) => row !== rows?.[i])) queryClient.setQueryData(key, updated)
    }
  }
}

/** For changes that move links across most records: merges, imports, and adding or archiving a customer. */
export function refreshEverything(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: crmKeys.all })
}
