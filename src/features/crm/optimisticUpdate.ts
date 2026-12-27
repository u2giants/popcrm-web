/**
 * Show an edit at once, and undo it if the save fails (issue #113).
 *
 * The one place that writes an unsaved value into cached lists. It does not
 * decide what is refreshed: that stays in each hook's `onSettled`, which must
 * refresh every prefix passed here, because loads paused by an edit only start
 * again on that refresh.
 */
import type { Query, QueryClient, QueryKey } from '@tanstack/react-query'

interface ShownEdit {
  before: object
  patch: object
  undone: boolean
}

// The edit that produced a row, so undoing a later edit can see past an
// earlier one that failed too. Entries go when the cache drops the row.
const shownEdits = new WeakMap<object, ShownEdit>()

/** Loads that an instant edit stopped. Their lists may miss changes, so they must load in full (#105). */
export const pausedLoads = new WeakSet<Query>()

function valueBefore<T extends object>(row: T, field: keyof T): T[keyof T] {
  const edit = shownEdits.get(row)
  return edit && (edit.undone || !(field in edit.patch)) ? valueBefore(edit.before as T, field) : row[field]
}

/**
 * Apply `patch` to record `id` in every loaded list under `prefixes`. A list
 * that has not loaded is left alone, so it keeps loading instead of looking
 * empty. Returns the undo: each changed field goes back to its earlier value,
 * unless it no longer holds the value shown here (a newer edit or a refresh).
 */
export async function optimisticUpdate<T extends { id: string }>(
  queryClient: QueryClient,
  prefixes: readonly QueryKey[],
  id: string,
  patch: Partial<T>,
): Promise<() => void> {
  for (const queryKey of prefixes) {
    for (const query of queryClient.getQueryCache().findAll({ queryKey, fetchStatus: 'fetching' })) pausedLoads.add(query)
  }
  await Promise.all(prefixes.map((queryKey) => queryClient.cancelQueries({ queryKey })))

  const rowIn = (key: QueryKey) => queryClient.getQueryData<T[]>(key)?.find((row) => row.id === id)
  const write = (key: QueryKey, values: Partial<T>) =>
    queryClient.setQueryData<T[]>(key, (rows) => rows?.map((row) => (row.id === id ? { ...row, ...values } : row)))

  const shown: { key: QueryKey; after: T; edit: ShownEdit }[] = []
  for (const [key] of prefixes.flatMap((queryKey) => queryClient.getQueriesData<T[]>({ queryKey }))) {
    const before = rowIn(key)
    if (!before) continue
    write(key, patch)
    // The cache stores its own copy, so read back the row that later checks compare with.
    const after = rowIn(key)
    if (!after || after === before) continue
    const edit = { before, patch, undone: false }
    shownEdits.set(after, edit)
    shown.push({ key, after, edit })
  }

  return () => {
    for (const { key, after, edit } of shown) {
      edit.undone = true
      const current = rowIn(key)
      if (!current) continue
      const fields = (Object.keys(patch) as (keyof T)[]).filter((field) => Object.is(current[field], after[field]))
      if (!fields.length) continue
      write(key, Object.fromEntries(fields.map((field) => [field, valueBefore(after, field)])) as Partial<T>)
    }
  }
}
