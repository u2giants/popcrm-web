/**
 * Bring a few changed contacts up to date in the loaded full contact lists,
 * without downloading the lists again (issue #105).
 *
 * `cacheMap.ts` decides when; `liveContactChanges` tells realtime which contacts
 * an announcement touches. A list must never stay silently wrong: whenever a
 * change cannot be placed with certainty, the list reloads in full.
 */
import type { Query, QueryClient } from '@tanstack/react-query'
import { logError } from '@/lib/errors'
import { ARCHIVED_READ, fetchContactChanges } from './api'
import type { CrmContact } from './contact'
import { pausedLoads } from './optimisticUpdate'
import { crmFamilies } from './queryKeys'

/** Above this many contacts, one full reload replaces the read by id. */
export const MOST_CONTACTS_READ_BY_ID = 50

const waitingIds = new WeakMap<QueryClient, Set<string>>()
const working = new WeakSet<QueryClient>()

const fullLists = (queryClient: QueryClient): Query[] =>
  [crmFamilies.allContacts, crmFamilies.contactSegment].flatMap((queryKey) => queryClient.getQueryCache().findAll({ queryKey }))

const reload = (queryClient: QueryClient, query: Query) =>
  void queryClient.invalidateQueries({ queryKey: query.queryKey, exact: true })

// Keys are `[…, { limit }]` for every contact, and `[…, segment, { limit }]`.
const limitOf = (query: Query) => (query.queryKey.at(-1) as { limit: number }).limit
const segmentOf = (query: Query) => (query.queryKey[1] === crmFamilies.contactSegment[1] ? query.queryKey[2] : null)

/** Loaded, not loading, and complete, so single contacts can be put in or taken out. */
const canPatch = (query: Query) =>
  query.state.status === 'success' && query.state.fetchStatus === 'idle' && limitOf(query) < 0 && !pausedLoads.has(query)

/**
 * One read at a time: contacts named meanwhile are read afterwards, so an older
 * answer can never replace a newer one.
 */
export async function refreshContacts(queryClient: QueryClient, ids: Iterable<string>): Promise<void> {
  const waiting = waitingIds.get(queryClient) ?? new Set<string>()
  waitingIds.set(queryClient, waiting)
  for (const id of ids) waiting.add(id)
  if (working.has(queryClient)) return

  working.add(queryClient)
  try {
    while (waiting.size) {
      const next = [...waiting]
      waiting.clear()
      await bringUpToDate(queryClient, next)
    }
  } finally {
    working.delete(queryClient)
  }
}

async function bringUpToDate(queryClient: QueryClient, ids: string[]): Promise<void> {
  const ready: Query[] = []
  for (const query of fullLists(queryClient)) {
    if (query.state.fetchStatus === 'fetching') {
      pausedLoads.delete(query)
      // It may have read these contacts before they changed, so look again once it ends.
      const again = () => void refreshContacts(queryClient, ids)
      void query.promise?.then(again, again)
    } else if (ids.length <= MOST_CONTACTS_READ_BY_ID && canPatch(query)) {
      ready.push(query)
    } else {
      pausedLoads.delete(query)
      reload(queryClient, query)
    }
  }
  if (!ready.length) return

  try {
    const { found, archivedIds } = await fetchContactChanges(ids)
    const gone = new Set([...ids, ...archivedIds])
    const oldestArchived = archivedIds.length >= ARCHIVED_READ ? archivedIds.at(-1) : undefined
    for (const query of ready) {
      const rows = query.state.data as CrmContact[] | undefined
      // Older archived contacts were not read, and this list may still show them.
      if (!rows || rows.some((row) => row.id === oldestArchived)) {
        reload(queryClient, query)
        continue
      }
      const segment = segmentOf(query)
      const shown = found.filter((change) => !segment || change.segment === segment).map((change) => change.contact)
      write(queryClient, query, rows, shown, gone)
    }
  } catch (error) {
    logError('contactLists.refreshContacts', error)
    for (const query of ready) reload(queryClient, query)
  }
}

/** Take `gone` out and put `shown` in, keeping the list's id order, age and "old" mark. */
function write(queryClient: QueryClient, query: Query, rows: CrmContact[], shown: CrmContact[], gone: Set<string>): void {
  const current = new Map(shown.map((contact) => [contact.id, contact]))
  const updated: CrmContact[] = []
  for (const row of rows) {
    const changed = current.get(row.id)
    if (changed) updated.push(changed)
    else if (!gone.has(row.id)) updated.push(row)
    current.delete(row.id)
  }
  if (current.size) {
    updated.push(...current.values())
    updated.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  }

  const { isInvalidated, dataUpdatedAt } = query.state
  queryClient.setQueryData(query.queryKey, updated, { updatedAt: dataUpdatedAt })
  if (isInvalidated) query.invalidate()
}

/** The parts of an announced change to `core.contact` or `core.contact_company` used here. */
export interface LiveContactChange {
  table: string
  eventType: string
  commit_timestamp: string
  errors: unknown
  new: object
  old: object
}

/**
 * Collects announced changes until the next refresh, and says which contacts
 * they touch. A deleted link names only itself. Commands that delete a link
 * also change a contact in the same transaction, which shares its commit time;
 * without one the contact is unknown.
 */
export function liveContactChanges() {
  const ids = new Set<string>()
  const contactCommits = new Set<string>()
  const deletedLinks = new Set<string>()
  let unknown = false

  return {
    add(change: LiveContactChange): void {
      const deleted = change.eventType === 'DELETE'
      const isLink = change.table === 'contact_company'
      const failed = Array.isArray(change.errors) ? change.errors.length > 0 : !!change.errors
      if (isLink && deleted && !failed && change.commit_timestamp) {
        deletedLinks.add(change.commit_timestamp)
        return
      }
      const row = (deleted ? change.old : change.new) as { id?: unknown; contact_id?: unknown }
      const id = isLink ? row.contact_id : row.id
      if (failed || typeof id !== 'string') {
        unknown = true
        return
      }
      ids.add(id)
      if (!isLink) contactCommits.add(change.commit_timestamp)
    },
    /** The contacts changed since the last call, or null when they are not all known. */
    take(): string[] | null {
      const known = !unknown && [...deletedLinks].every((commit) => contactCommits.has(commit))
      const changed = known ? [...ids] : null
      for (const seen of [ids, contactCommits, deletedLinks]) seen.clear()
      unknown = false
      return changed
    },
  }
}
