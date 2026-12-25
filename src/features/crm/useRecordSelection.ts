import { useCallback, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery, type QueryKey, type UseQueryResult } from '@tanstack/react-query'

const RECORD_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Where a linked record stands. `none` means the address names no record. */
export type RecordLinkState = 'none' | 'loading' | 'found' | 'missing' | 'failed'

export interface RecordLink {
  state: RecordLinkState
  retry: () => void
  dismiss: () => void
}

interface RecordSource<T> {
  /** The query that loads `items`. A record is looked up only once it has finished. */
  list: Pick<UseQueryResult<T[]>, 'isPending' | 'isError' | 'isPlaceholderData' | 'refetch'>
  /**
   * The cache family the looked-up record is kept in (issue #103), as a list of
   * none or one, so the usual refreshes and unsaved edits reach it too.
   */
  family: QueryKey
  /** Reads one record. Leave out when `items` holds every record: the list is then loaded again instead. */
  fetchById?: (id: string) => Promise<T | null>
}

/**
 * Deep-linkable record selection backed by a URL query param (e.g. ?message=<id>).
 * Returns the record (or null), a setter that keeps the URL in sync, and the
 * link's state for `RecordLinkNotice`. A record outside `items` is read by id,
 * so "not in these rows" is never mistaken for "no such record" (issue #130).
 */
export function useRecordSelection<T extends { id: string }>(
  param: string,
  items: T[],
  { list, family, fetchById }: RecordSource<T>,
) {
  const [searchParams, setSearchParams] = useSearchParams()
  const id = searchParams.get(param) || null

  const inItems = useMemo(() => items.find((i) => i.id === id) ?? null, [items, id])
  // An open record can leave the rows, for example when it moves to another tab.
  // Its last row keeps the panel open while it is read by id.
  const [lastRow, setLastRow] = useState<T | null>(null)
  if (inItems && inItems !== lastRow) setLastRow(inItems)

  const listReady = list.isError || (!list.isPending && !list.isPlaceholderData)
  const validId = id !== null && RECORD_ID.test(id)
  const read = useQuery({
    queryKey: [...family, 'linked', id],
    queryFn: async (): Promise<T[]> => {
      if (fetchById) {
        const row = await fetchById(id!)
        return row ? [row] : []
      }
      const { data } = await list.refetch({ cancelRefetch: false, throwOnError: true })
      return (data ?? []).filter((row) => row.id === id)
    },
    enabled: validId && !inItems && listReady,
    // Always ask again: the record may have been removed since it was last opened.
    staleTime: 0,
  })

  const selected =
    id === null ? null : inItems ?? read.data?.[0] ?? (validId && read.isPending && lastRow?.id === id ? lastRow : null)

  let state: RecordLinkState = 'loading'
  if (id === null) state = 'none'
  else if (selected) state = 'found'
  else if (listReady && !validId) state = 'missing'
  else if (listReady && !read.isFetching) {
    if (read.isError) state = 'failed'
    else if (read.data) state = 'missing'
  }

  const select = useCallback(
    (next: T | null) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev)
          if (next) params.set(param, next.id)
          else params.delete(param)
          return params
        },
        { replace: true },
      )
    },
    [param, setSearchParams],
  )

  const link: RecordLink = { state, retry: () => void read.refetch(), dismiss: () => select(null) }
  return [selected, select, link] as const
}
