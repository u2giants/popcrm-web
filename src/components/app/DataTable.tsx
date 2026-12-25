import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, ChevronsUpDown, Columns3, GripVertical, ListFilter, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingState, EmptyState } from '@/components/app/states'
import { columnDistinctValues } from '@/components/app/columnFilters'
import { writeRows, type WriteRowsResult } from '@/components/app/writeRows'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import { logError } from '@/lib/errors'

type Breakpoint = 'sm' | 'md' | 'lg' | 'xl'

const HIDE_CLASS: Record<Breakpoint, string> = {
  sm: 'hidden sm:table-cell',
  md: 'hidden md:table-cell',
  lg: 'hidden lg:table-cell',
  xl: 'hidden xl:table-cell',
}

/**
 * Passed as the 4th onCellEdit argument. When `bulk` is true the caller must
 * throw on failure instead of toasting, so the table can report one summary.
 */
export interface CellEditContext {
  bulk: boolean
}

/** Rows written at once by a bulk edit or drag-copy: fast, without flooding the API. */
const BULK_CONCURRENCY = 6

export interface EditOption {
  value: string
  label: string
}

export interface Column<T> {
  key: string
  header: ReactNode
  cell: (row: T) => ReactNode
  sortValue?: (row: T) => string | number | null | undefined
  filterValue?: (row: T) => string | number | null | undefined
  /** Optional display label for a raw filterValue string shown in the popover. */
  filterLabel?: (value: string) => string
  /** Show a per-column quick-search box in the header. Defaults to filterable && !numeric. */
  headerSearch?: boolean
  /** Make cells inline-editable: clicking a cell opens a value dropdown instead of the row action. */
  editOptions?: EditOption[] | ((row: T) => EditOption[])
  /** Allow a typed value that is not already in editOptions (for shared free-text lists). */
  allowCustomEditValue?: boolean
  customEditLabel?: string
  /** Current raw value of an editable cell (used by the editor + drag-to-copy). */
  editValue?: (row: T) => string | null | undefined
  /** When set, this cell opens the row detail action. */
  opensDetail?: boolean
  className?: string
  headClassName?: string
  hideBelow?: Breakpoint
  numeric?: boolean
  width?: number
  minWidth?: number
}

// Overlays (edit dropdown, filter popover, header autocomplete) are position:fixed
// off the anchor cell's rect. Near the bottom of the window that ran straight off
// the screen and the list became unreachable, so every overlay flips above its
// anchor when there is not enough room below, and is clamped to the viewport.
const OVERLAY_MARGIN = 8
const OVERLAY_MIN_HEIGHT = 140
type OverlayPlacement = { top?: number; bottom?: number; left: number; maxHeight: number }
function placeOverlay(
  anchorRect: { top: number; bottom: number; left: number },
  width: number,
  preferredHeight: number,
): OverlayPlacement {
  const below = window.innerHeight - anchorRect.bottom - OVERLAY_MARGIN
  const above = anchorRect.top - OVERLAY_MARGIN
  const left = Math.max(OVERLAY_MARGIN, Math.min(anchorRect.left, window.innerWidth - width - OVERLAY_MARGIN))
  const flip = below < Math.min(preferredHeight, OVERLAY_MIN_HEIGHT) && above > below
  return flip
    ? { bottom: window.innerHeight - anchorRect.top + 2, left, maxHeight: Math.min(preferredHeight, above) }
    : { top: anchorRect.bottom + 2, left, maxHeight: Math.min(preferredHeight, below) }
}

export function DataTable<T>({
  rows,
  columns,
  getRowId,
  onRowClick,
  onCellEdit,
  runBulk = (job) => job(),
  selectable,
  selectionActions,
  loading,
  emptyTitle = 'No records found',
  emptyDescription,
  emptyIcon,
  pageSize = 50,
  initialSort,
  groupBy,
  externalPagination,
  resetKey,
}: {
  rows: T[]
  columns: Column<T>[]
  getRowId: (row: T) => string
  onRowClick?: (row: T) => void
  /** Persist an inline edit / drag-copy. Called once per affected row. */
  onCellEdit?: (row: T, columnKey: string, value: string, edit?: CellEditContext) => void | Promise<void>
  /** Wraps each bulk edit and many-row drag-copy, so the caller can treat its saves as one job. */
  runBulk?: <R>(job: () => Promise<R>) => Promise<R>
  loading?: boolean
  emptyTitle?: string
  emptyDescription?: string
  emptyIcon?: ReactNode
  pageSize?: number
  initialSort?: { key: string; dir: 'asc' | 'desc' }
  groupBy?: (row: T) => ReactNode
  /**
   * The caller renders its own pager below the table (server-side pages).
   * Hides the built-in footer pager, which would otherwise page only the
   * fetched slice and show a dead Next button next to the real one.
   */
  externalPagination?: boolean
  /**
   * The page index resets to 0 whenever this changes (and whenever the row
   * count changes). Pass the active tab id when one table serves several tabs,
   * so switching tabs never strands the pager on the old tab's page (issue #45).
   */
  resetKey?: string | number
  /**
   * Show a checkbox column plus a bulk bar. With `onCellEdit` set, the bar can
   * apply one value (status, stage, …) to every selected row at once.
   */
  selectable?: boolean
  /** Extra buttons for the bulk bar, e.g. Merge. Gets the selected rows. */
  selectionActions?: (rows: T[], clearSelection: () => void) => ReactNode
}) {
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(initialSort ?? null)
  const [filterSets, setFilterSets] = useState<Record<string, string[]>>({})
  const [searchText, setSearchText] = useState<Record<string, string>>({})
  const [openFilter, setOpenFilter] = useState<string | null>(null)
  const [filterSearch, setFilterSearch] = useState('')
  const [filterPos, setFilterPos] = useState<OverlayPlacement | null>(null)
  const [autocomplete, setAutocomplete] = useState<({ key: string; width: number } & OverlayPlacement) | null>(null)
  const [rowsPerPage, setRowsPerPage] = useState<number | 'all'>(pageSize)
  const [colOrder, setColOrder] = useState<string[]>(() => columns.map((c) => c.key))
  const [colHidden, setColHidden] = useState<Record<string, boolean>>({})
  const [colWidths, setColWidths] = useState<Record<string, number>>(() =>
    Object.fromEntries(columns.map((c) => [c.key, c.width ?? 0])),
  )
  const [colMenuOpen, setColMenuOpen] = useState(false)
  const [page, setPage] = useState(0)
  const dragKey = useRef<string | null>(null)
  const [dropKey, setDropKey] = useState<string | null>(null)
  const resizing = useRef<{ key: string; startX: number; startW: number } | null>(null)
  const filterPopoverRef = useRef<HTMLDivElement | null>(null)
  const editDropdownRef = useRef<HTMLDivElement | null>(null)

  // Inline editing + drag-to-copy state
  // Row selection (checkbox column + bulk bar)
  const [rawSelectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  // Anchor row for shift-click ranges. State (not a ref) so it can be reset
  // from callbacks handed to the caller's bulk-bar actions.
  const [selectAnchor, setSelectAnchor] = useState<string | null>(null)
  const [bulkKey, setBulkKey] = useState('')
  const [bulkValue, setBulkValue] = useState('')
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null)

  const [editCell, setEditCell] = useState<({ rowId: string; key: string } & OverlayPlacement) | null>(null)
  const [editQuery, setEditQuery] = useState('')
  const [fill, setFill] = useState<{ key: string; sourceRowId: string; value: string; throughIndex: number } | null>(null)
  const fillRef = useRef(fill)
  useEffect(() => { fillRef.current = fill }, [fill])
  // Removes a running drag-copy's window listeners. Also run when the table
  // closes, so letting go of the mouse afterwards saves nothing (issue #115).
  const stopFill = useRef<(() => void) | null>(null)
  useEffect(() => () => stopFill.current?.(), [])

  const byKey = useMemo(() => Object.fromEntries(columns.map((c) => [c.key, c])), [columns])

  // colOrder holds the user's drag-reorder preference, not the column set, so
  // reconcile it against the current columns at render: keys the caller no
  // longer passes are ignored, and newly-added ones append at the end. Without
  // this a caller that changes its column list would have the new columns
  // silently dropped, because rendering filters strictly by colOrder.
  const orderedCols = useMemo(() => {
    const keys = columns.map((c) => c.key)
    const kept = colOrder.filter((k) => keys.includes(k))
    const added = keys.filter((k) => !kept.includes(k))
    return [...kept, ...added].flatMap((k) => byKey[k] ?? [])
  }, [colOrder, columns, byKey])
  const allVisibleCols = orderedCols.filter((c) => !colHidden[c.key])
  const hasExplicitDetailCols = columns.some((c) => c.opensDetail)
  // When no column is marked opensDetail, every plain cell opens the row on
  // click; the first of those also carries the keyboard trigger button, so a
  // row costs one Tab stop instead of one per cell (issue #60).
  const implicitDetailKey =
    onRowClick && !hasExplicitDetailCols
      ? allVisibleCols.find((c) => !(!!c.editOptions && !!onCellEdit))?.key ?? null
      : null

  function editOptionsFor(col: Column<T>, row: T): EditOption[] {
    if (!col.editOptions) return []
    return typeof col.editOptions === 'function' ? col.editOptions(row) : col.editOptions
  }

  /** Could staff have picked this value on this row by hand? Drag-copy writes nothing else (issue #128). */
  function canTakeValue(col: Column<T>, row: T, value: string): boolean {
    return (!!col.allowCustomEditValue && value !== '') || editOptionsFor(col, row).some((o) => o.value === value)
  }

  const activeFilterEntries = useMemo(
    () => Object.entries(filterSets).filter(([, v]) => v.length > 0),
    [filterSets],
  )
  const activeSearchEntries = useMemo(
    () => Object.entries(searchText).filter(([, v]) => v.trim()),
    [searchText],
  )
  const activeCount = activeFilterEntries.length + activeSearchEntries.length

  const filtered = useMemo(() => {
    if (!activeFilterEntries.length && !activeSearchEntries.length) return rows
    return rows.filter((row) => {
      for (const [key, selected] of activeFilterEntries) {
        const col = byKey[key]
        const valueOf = col?.filterValue ?? col?.sortValue
        // Compare trimmed: the popover's distinct values are built trimmed
        // (columnDistinctValues), so a row stored as 'Acme ' must still match
        // an 'Acme' tick (issue #45).
        if (valueOf && !selected.includes(String(valueOf(row) ?? '').trim())) return false
      }
      for (const [key, text] of activeSearchEntries) {
        const col = byKey[key]
        const valueOf = col?.filterValue ?? col?.sortValue
        if (!valueOf) continue
        // Match the raw value AND the displayed label. The autocomplete below
        // suggests labels (filterLabel), and the filter popover lists labels
        // too, so matching only the raw value made picking a suggestion on a
        // labelled column (Email Routing's Method / Status) return no rows.
        const raw = String(valueOf(row) ?? '')
        const needle = text.trim().toLowerCase()
        if (raw.toLowerCase().includes(needle)) continue
        const display = col?.filterLabel ? col.filterLabel(raw) : raw
        if (!display.toLowerCase().includes(needle)) return false
      }
      return true
    })
  }, [rows, activeFilterEntries, activeSearchEntries, byKey])

  const sorted = useMemo(() => {
    if (!sort) return filtered
    const col = byKey[sort.key]
    if (!col?.sortValue) return filtered
    const sv = col.sortValue
    const factor = sort.dir === 'asc' ? 1 : -1
    return [...filtered].sort((a, b) => {
      const av = sv(a), bv = sv(b)
      if (av == null && bv == null) return 0
      if (av == null) return 1
      if (bv == null) return -1
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * factor
      return String(av).localeCompare(String(bv)) * factor
    })
  }, [filtered, sort, byKey])

  const effectivePageSize = rowsPerPage === 'all' ? Math.max(sorted.length, 1) : rowsPerPage
  const pageCount = Math.max(1, Math.ceil(sorted.length / effectivePageSize))
  const safePage = Math.min(page, pageCount - 1)
  const pageRows = sorted.slice(safePage * effectivePageSize, safePage * effectivePageSize + effectivePageSize)

  // A page index chosen on one tab survives a rows swap when one table serves
  // several tabs: the pager then shows dead Previous state or a page past the
  // new list. Reset during render (the React prop-change pattern — no effect)
  // whenever the row count or the caller's resetKey changes (issue #45).
  const [pageEpoch, setPageEpoch] = useState({ length: rows.length, resetKey })
  if (rows.length !== pageEpoch.length || resetKey !== pageEpoch.resetKey) {
    setPageEpoch({ length: rows.length, resetKey })
    setPage(0)
  }

  const pageRowIndex = useMemo(() => {
    const m = new Map<string, number>()
    pageRows.forEach((r, i) => m.set(getRowId(r), i))
    return m
  }, [pageRows, getRowId])

  const sortedIds = useMemo(() => sorted.map(getRowId), [sorted, getRowId])
  // Ignore ids that have left the table (search, refetch) so the count is honest.
  const selectedIds = useMemo(
    () => new Set(sortedIds.filter((id) => rawSelectedIds.has(id))),
    [sortedIds, rawSelectedIds],
  )
  const selectedRows = useMemo(
    () => sorted.filter((r) => selectedIds.has(getRowId(r))),
    [sorted, selectedIds, getRowId],
  )

  const clearSelection = useCallback(() => {
    setSelectAnchor(null)
    setSelectedIds(new Set())
  }, [])

  /** Plain click toggles one row; shift-click applies that row's new state across the span. */
  function toggleSelection(id: string, shiftKey: boolean) {
    if (!shiftKey || selectAnchor === null) setSelectAnchor(id)
    setSelectedIds((current) => {
      const next = new Set(current)
      const from = selectAnchor === null ? -1 : sortedIds.indexOf(selectAnchor)
      const to = sortedIds.indexOf(id)
      if (shiftKey && from >= 0 && to >= 0 && from !== to) {
        const select = !current.has(id)
        for (const rowId of sortedIds.slice(Math.min(from, to), Math.max(from, to) + 1)) {
          if (select) next.add(rowId)
          else next.delete(rowId)
        }
        return next
      }
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // Columns a bulk edit can write to: the same ones that are inline-editable.
  const bulkColumns = onCellEdit ? allVisibleCols.filter((c) => !!c.editOptions) : []
  const bulkCol = bulkColumns.find((c) => c.key === bulkKey) ?? bulkColumns[0]
  const bulkOptions: EditOption[] = useMemo(() => {
    if (!bulkCol) return []
    if (typeof bulkCol.editOptions !== 'function') return bulkCol.editOptions ?? []
    // Row-dependent option lists: offer the values every selected row allows.
    const [first, ...rest] = selectedRows.map((r) => editOptionsFor(bulkCol, r))
    if (!first) return []
    return first.filter((o) => rest.every((l) => l.some((x) => x.value === o.value)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bulkCol, selectedRows])

  // Row-dependent option lists shrink or shift as the selection changes, so a
  // chosen value can drop out of what the dropdown offers. Derive the live
  // value instead of storing a reset: Apply must never write a value the user
  // cannot see selected (issue #45).
  const liveBulkValue = bulkOptions.some((o) => o.value === bulkValue) ? bulkValue : ''

  async function applyBulkValue() {
    if (!bulkCol || !liveBulkValue || !onCellEdit) return
    const col = bulkCol
    const value = liveBulkValue
    const label = bulkOptions.find((o) => o.value === value)?.label ?? value
    // Snapshot now: the rows refetch while we write, which must not shrink the job.
    const targets = selectedRows.filter((row) => {
      const current = col.editValue ? String(col.editValue(row) ?? '') : ''
      return current !== value
    })
    if (targets.length === 0) {
      toast.info(`Already ${label}`, { description: 'Every selected row already has that value.' })
      return
    }
    setBulkBusy(true)
    setBulkProgress({ done: 0, total: targets.length })
    let result: WriteRowsResult<T>
    try {
      result = await runBulk(() => writeRows(targets, (row) => onCellEdit(row, col.key, value, { bulk: true }), {
        concurrency: BULK_CONCURRENCY,
        onProgress: (done, total) => setBulkProgress({ done, total }),
      }))
    } finally {
      setBulkBusy(false)
      setBulkProgress(null)
    }
    reportManyRowSave(result, label, 'DataTable.applyBulkValue')
    if (result.failed.length === 0) {
      setBulkValue('')
      clearSelection()
    }
  }

  /** One summary for a many-row save. Failed rows are left selected for a retry. */
  function reportManyRowSave({ saved, failed, firstError }: WriteRowsResult<T>, label: string, source: string) {
    if (failed.length === 0) {
      toast.success(`Set ${saved.length.toLocaleString()} ${saved.length === 1 ? 'row' : 'rows'} to ${label}`)
      return
    }
    const retryHint = selectable ? ' The failed rows stay selected so you can retry.' : ''
    toast.error(`${failed.length.toLocaleString()} of ${(saved.length + failed.length).toLocaleString()} rows were not saved`, {
      description: `${saved.length.toLocaleString()} saved.${retryHint} ${logError(source, firstError)}`,
      duration: 15_000,
    })
    if (selectable) setSelectedIds(new Set(failed.map(getRowId)))
  }

  const SELECT_KEY = '__select'
  const selectColumn: Column<T> = {
    key: SELECT_KEY,
    width: 44,
    header: (
      <input
        type="checkbox"
        // Only the rows on screen: a bulk action must never reach rows on other pages.
        aria-label="Select all rows on this page"
        checked={pageRows.length > 0 && pageRows.every((r) => selectedIds.has(getRowId(r)))}
        ref={(el) => {
          if (el) {
            const onPage = pageRows.filter((r) => selectedIds.has(getRowId(r))).length
            el.indeterminate = onPage > 0 && onPage < pageRows.length
          }
        }}
        onChange={(event) => {
          setSelectAnchor(null)
          const ids = pageRows.map(getRowId)
          setSelectedIds((current) => {
            const next = new Set(current)
            for (const id of ids) {
              if (event.target.checked) next.add(id)
              else next.delete(id)
            }
            return next
          })
        }}
        onClick={(event) => event.stopPropagation()}
        className="size-4 accent-primary"
      />
    ),
    cell: (row) => (
      <input
        type="checkbox"
        aria-label="Select row"
        checked={selectedIds.has(getRowId(row))}
        // Toggling happens on click so shift-click can extend a range.
        onChange={() => undefined}
        onClick={(event) => {
          event.stopPropagation()
          toggleSelection(getRowId(row), event.shiftKey)
        }}
        className="size-4 accent-primary"
      />
    ),
  }
  const renderCols = selectable ? [selectColumn, ...allVisibleCols] : allVisibleCols

  // Distinct values per column (for popover + autocomplete), from ALL rows.
  // Computed once per rows/columns change instead of per header-search
  // keystroke: the memos below read this map, so typing never rescans every
  // row (issue #46).
  const distinctByColumn = useMemo(() => {
    const out = new Map<string, string[]>()
    for (const col of columns) {
      const valueOf = col.filterValue ?? col.sortValue
      if (valueOf) out.set(col.key, columnDistinctValues(rows, valueOf))
    }
    return out
  }, [columns, rows])

  function distinctValues(key: string): string[] {
    return distinctByColumn.get(key) ?? []
  }

  const openFilterValues = useMemo(
    () => (openFilter ? distinctByColumn.get(openFilter) ?? [] : []),
    [openFilter, distinctByColumn],
  )
  const filteredPopoverValues = useMemo(() => {
    const q = filterSearch.trim().toLowerCase()
    return q ? openFilterValues.filter((v) => v.toLowerCase().includes(q)) : openFilterValues
  }, [openFilterValues, filterSearch])

  // Autocomplete suggestions for the active header search box.
  const acSuggestions = useMemo(() => {
    if (!autocomplete) return []
    const q = (searchText[autocomplete.key] ?? '').trim().toLowerCase()
    if (!q) return []
    const col = byKey[autocomplete.key]
    return (distinctByColumn.get(autocomplete.key) ?? [])
      .map((v) => (col?.filterLabel ? col.filterLabel(v) : v))
      .filter((v) => v.toLowerCase().includes(q))
      .slice(0, 8)
  }, [autocomplete, searchText, byKey, distinctByColumn])

  // Close filter popover on outside click / Escape.
  useEffect(() => {
    if (!openFilter) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpenFilter(null)
    }
    function onPointer(e: PointerEvent) {
      // A pointerdown on the funnel trigger of the open filter is not an
      // outside click: the trigger's own click handler then toggles the
      // popover closed. Closing here instead would let that same click reopen
      // it, so the funnel could never close its own popover (issue #45).
      const target = e.target as HTMLElement | null
      if (target?.closest(`[data-filter-trigger="${openFilter}"]`)) return
      if (filterPopoverRef.current && !filterPopoverRef.current.contains(e.target as Node)) {
        setOpenFilter(null)
      }
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [openFilter])

  // Fixed-position overlays are placed once from the anchor's rect and do not
  // follow scroll. Scrolling the page or a container would leave them floating
  // over the wrong rows, so any scroll outside an overlay's own list closes
  // them (issue #45).
  useEffect(() => {
    if (!openFilter && !editCell && !autocomplete) return
    function onScroll(e: Event) {
      const target = e.target as Node
      if (filterPopoverRef.current?.contains(target)) return
      if (editDropdownRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('[data-testid="header-autocomplete"]')) return
      setOpenFilter(null)
      setEditCell(null)
      setAutocomplete(null)
    }
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    return () => document.removeEventListener('scroll', onScroll, { capture: true })
  }, [openFilter, editCell, autocomplete])

  // Close edit dropdown on Escape or outside click.
  useEffect(() => {
    if (!editCell) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setEditCell(null)
    }
    function onPointer(e: PointerEvent) {
      if (editDropdownRef.current && !editDropdownRef.current.contains(e.target as Node)) {
        setEditCell(null)
      }
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [editCell])

  function toggleSort(key: string) {
    setPage(0)
    setSort((prev) => {
      if (prev?.key !== key) return { key, dir: 'asc' }
      if (prev.dir === 'asc') return { key, dir: 'desc' }
      return null
    })
  }

  function openFilterFor(key: string, btn: HTMLElement) {
    if (openFilter === key) { setOpenFilter(null); return }
    setFilterSearch('')
    const rect = btn.getBoundingClientRect()
    setFilterPos(placeOverlay(rect, 228, 320))
    setOpenFilter(key)
  }

  function toggleFilterValue(key: string, value: string) {
    setPage(0)
    setFilterSets((prev) => {
      const current = prev[key] ?? []
      const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value]
      if (!next.length) return Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key))
      return { ...prev, [key]: next }
    })
  }

  function selectAllValues(key: string) {
    setPage(0)
    setFilterSets((prev) => ({ ...prev, [key]: distinctValues(key) }))
  }

  function clearColFilter(key: string) {
    setPage(0)
    setFilterSets((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key)))
  }

  function setColSearch(key: string, value: string, input: HTMLInputElement) {
    setPage(0)
    setSearchText((prev) => {
      if (!value) return Object.fromEntries(Object.entries(prev).filter(([k]) => k !== key))
      return { ...prev, [key]: value }
    })
    const rect = input.getBoundingClientRect()
    setAutocomplete(value ? { key, width: rect.width, ...placeOverlay(rect, rect.width, 220) } : null)
  }

  // Column resize via mouse drag
  function onResizeDown(e: React.MouseEvent, key: string) {
    e.preventDefault()
    e.stopPropagation()
    const th = (e.currentTarget as HTMLElement).closest('th') as HTMLTableCellElement | null
    const table = th?.closest('table')
    const measured = Object.fromEntries(
      Array.from(table?.querySelectorAll<HTMLTableCellElement>('thead th[data-column-key]') ?? [])
        .map((cell) => [cell.dataset.columnKey!, Math.round(cell.getBoundingClientRect().width)]),
    )
    setColWidths((prev) => ({ ...prev, ...measured }))
    resizing.current = { key, startX: e.clientX, startW: measured[key] ?? th?.offsetWidth ?? colWidths[key] ?? 160 }
    function onMove(ev: MouseEvent) {
      const r = resizing.current
      if (!r) return
      const minW = byKey[r.key]?.minWidth ?? 80
      setColWidths((prev) => ({ ...prev, [r.key]: Math.max(minW, r.startW + (ev.clientX - r.startX)) }))
    }
    function onUp() {
      resizing.current = null
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  // Column reorder via HTML5 drag
  function onDrop(targetKey: string) {
    const from = dragKey.current
    if (!from || from === targetKey) { setDropKey(null); return }
    setColOrder((prev) => {
      const next = prev.filter((k) => k !== from)
      const i = next.indexOf(targetKey)
      next.splice(i, 0, from)
      return next
    })
    dragKey.current = null
    setDropKey(null)
  }

  /** What a copied value is called in the summary; never a raw record id. */
  function fillLabel(col: Column<T>, sourceRow: T, value: string): string {
    if (!value) return 'blank'
    const option = editOptionsFor(col, sourceRow).find((o) => o.value === value)
    return option?.label ?? (col.allowCustomEditValue ? value : 'the copied value')
  }

  function reportSkippedRows(count: number) {
    if (count === 0) return
    toast.info(count === 1
      ? '1 row skipped: that choice is not available for it.'
      : `${count.toLocaleString()} rows skipped: that choice is not available for them.`)
  }

  // Spreadsheet-style fill: drag the handle down/up the same column to copy a value.
  function onFillDown(e: React.MouseEvent, key: string, sourceRowId: string, value: string) {
    e.preventDefault()
    e.stopPropagation()
    stopFill.current?.()
    const startIndex = pageRowIndex.get(sourceRowId)
    if (startIndex === undefined) return
    const sourceRow = pageRows[startIndex]
    if (sourceRow === undefined) return
    setFill({ key, sourceRowId, value, throughIndex: startIndex })
    function onMove(ev: MouseEvent) {
      const el = document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null
      const td = el?.closest('td[data-row-index]') as HTMLElement | null
      if (!td) return
      const idx = Number(td.getAttribute('data-row-index'))
      // Same row index -> same fill state: return the previous object so React
      // skips the re-render instead of re-running on every mouse move (#46).
      if (!Number.isNaN(idx)) setFill((f) => (f && f.throughIndex !== idx ? { ...f, throughIndex: idx } : f))
    }
    const finishFill = async () => {
      stopFill.current?.()
      const f = fillRef.current
      setFill(null)
      if (!f || !onCellEdit) return
      const lo = Math.min(startIndex, f.throughIndex)
      const hi = Math.max(startIndex, f.throughIndex)
      const col = byKey[f.key]
      if (!col) return
      const changing = pageRows.slice(lo, hi + 1).filter((row) => String(col.editValue?.(row) ?? '') !== f.value)
      const targets = changing.filter((row) => canTakeValue(col, row, f.value))
      const skipped = changing.length - targets.length
      const [firstTarget, ...otherTargets] = targets
      if (firstTarget === undefined) {
        reportSkippedRows(skipped)
        return
      }
      // One changed row is an ordinary single edit; the page reports it.
      if (otherTargets.length === 0) {
        await onCellEdit(firstTarget, f.key, f.value)
        reportSkippedRows(skipped)
        return
      }
      const result = await runBulk(() => writeRows(targets, (row) => onCellEdit(row, f.key, f.value, { bulk: true }), {
        concurrency: BULK_CONCURRENCY,
      }))
      reportManyRowSave(result, fillLabel(col, sourceRow, f.value), 'DataTable.onFillDown')
      reportSkippedRows(skipped)
    }
    function onUp() {
      // onCellEdit reports a failed single edit; reportManyRowSave the rest.
      void finishFill()
    }
    stopFill.current = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      stopFill.current = null
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  function fillRangeHas(rowId: string, key: string): boolean {
    const f = fill
    if (!f || f.key !== key) return false
    const src = pageRowIndex.get(f.sourceRowId)
    const idx = pageRowIndex.get(rowId)
    if (src == null || idx == null) return false
    return idx >= Math.min(src, f.throughIndex) && idx <= Math.max(src, f.throughIndex)
  }

  // Open a cell's edit dropdown anchored to a cell element (click and keyboard).
  function openEditorFor(anchor: HTMLElement, rowId: string, key: string) {
    const r = anchor.getBoundingClientRect()
    setEditQuery('')
    setEditCell({ rowId, key, ...placeOverlay(r, 220, 280) })
  }

  // Keyboard equivalent of the drag-to-copy handle: Enter/Space copies the
  // cell's value down to the next row (issue #60).
  function onFillKeyDown(e: React.KeyboardEvent, key: string, sourceRowId: string, value: string) {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    e.stopPropagation()
    if (!onCellEdit) return
    const idx = pageRowIndex.get(sourceRowId)
    if (idx == null) return
    const target = pageRows[idx + 1]
    if (!target) return
    const col = byKey[key]
    if (!col || String(col.editValue?.(target) ?? '') === value) return
    if (!canTakeValue(col, target, value)) {
      reportSkippedRows(1)
      return
    }
    void onCellEdit(target, key, value)
  }

  if (loading) {
    return (
      <div className="overflow-hidden rounded-[13px] border bg-card p-2">
        <LoadingState rows={8} />
      </div>
    )
  }

  if (!rows.length) {
    return <EmptyState title={emptyTitle} description={emptyDescription} icon={emptyIcon} />
  }

  const hasWidths = renderCols.some((c) => (colWidths[c.key] ?? 0) > 0)
  const tableWidth = hasWidths
    ? renderCols.reduce((sum, col) => sum + (colWidths[col.key] || col.width || col.minWidth || 120), 0)
    : undefined

  return (
    <div
      className="overflow-hidden rounded-[13px] border bg-card"
      onClick={() => {
        if (colMenuOpen) setColMenuOpen(false)
        if (openFilter) setOpenFilter(null)
        if (editCell) setEditCell(null)
        if (autocomplete) setAutocomplete(null)
      }}
    >
      {/* Toolbar */}
      <div
        className="flex items-center gap-2 border-b bg-card px-[10px] py-[7px]"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="text-[11.5px] font-[500] text-muted-foreground">
          {sorted.length.toLocaleString()} rows
          {activeCount > 0 ? ` · ${activeCount} filter${activeCount !== 1 ? 's' : ''} active` : ''}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          {activeCount > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="h-[28px] gap-1.5 px-[10px] text-[12px]"
              onClick={() => { setFilterSets({}); setSearchText({}) }}
              title="Clear all filters"
            >
              <X className="size-[13px] " />
              Clear filters
            </Button>
          )}
          {/* Columns visibility menu */}
          <div className="relative">
            <Button
              variant="ghost"
              size="sm"
              className="h-[28px] gap-1.5 px-[10px] text-[12px]"
              onClick={(e) => { e.stopPropagation(); setColMenuOpen((o) => !o) }}
            >
              <Columns3 className="size-[14px]" />
              Columns
            </Button>
            {colMenuOpen && (
              <div
                className="absolute right-0 top-[calc(100%+6px)] z-20 w-[220px] overflow-y-auto rounded-[11px] border bg-popover p-[7px]"
                style={{ maxHeight: 320, boxShadow: 'var(--shadow-lg)' }}
                onClick={(e) => e.stopPropagation()}
              >
                {orderedCols.map((col) => (
                  <button
                    key={col.key}
                    className="flex w-full cursor-grab items-center gap-[9px] rounded-[7px] px-[8px] py-[6px] text-[12.5px] hover:bg-accent"
                    draggable={col.key !== SELECT_KEY}
                    onDragStart={() => { dragKey.current = col.key }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => onDrop(col.key)}
                    onClick={() => setColHidden((h) => ({ ...h, [col.key]: !h[col.key] }))}
                  >
                    <GripVertical className="size-[13px] shrink-0 text-muted-foreground" />
                    <span
                      className={cn(
                        'flex size-[16px] shrink-0 items-center justify-center rounded-[5px] border',
                        !colHidden[col.key]
                          ? 'border-primary bg-primary text-primary-foreground'
                          : 'border-border-strong',
                      )}
                    >
                      {!colHidden[col.key] && (
                        <svg className="size-[11px]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                        </svg>
                      )}
                    </span>
                    <span className="flex-1 truncate text-left">{col.header}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bulk bar for the current selection */}
      {selectable && (selectedIds.size > 0 || bulkBusy) && (
        <div
          className="flex flex-wrap items-center gap-2 border-b bg-primary/5 px-[10px] py-[7px]"
          onClick={(e) => e.stopPropagation()}
        >
          <span className="text-[12.5px] font-[600]">{selectedIds.size.toLocaleString()} selected</span>
          {bulkCol && (
            <>
              <span className="text-[12px] text-muted-foreground">Set</span>
              <select
                aria-label="Field to set"
                className="rounded-[7px] border bg-background px-[7px] py-[4px] text-[12px] outline-none focus:border-ring"
                value={bulkCol.key}
                onChange={(e) => { setBulkKey(e.target.value); setBulkValue('') }}
              >
                {bulkColumns.map((c) => (
                  <option key={c.key} value={c.key}>{String(c.header)}</option>
                ))}
              </select>
              <select
                aria-label="Value to apply"
                className="min-w-[150px] rounded-[7px] border bg-background px-[7px] py-[4px] text-[12px] outline-none focus:border-ring"
                value={liveBulkValue}
                onChange={(e) => setBulkValue(e.target.value)}
              >
                <option value="">Choose value…</option>
                {bulkOptions.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
              <Button
                size="sm"
                className="h-[28px] px-[10px] text-[12px]"
                disabled={!liveBulkValue || bulkBusy}
                onClick={() => void applyBulkValue()}
              >
                {bulkBusy
                  ? `Applying ${bulkProgress?.done.toLocaleString() ?? 0} of ${bulkProgress?.total.toLocaleString() ?? 0}…`
                  : 'Apply to selected'}
              </Button>
            </>
          )}
          {selectionActions?.(selectedRows, clearSelection)}
          <Button
            variant="ghost"
            size="sm"
            className="ml-auto h-[28px] px-[10px] text-[12px]"
            onClick={clearSelection}
          >
            Clear selection
          </Button>
        </div>
      )}

      {/* Scrollable table */}
      <div className="overflow-auto pb-px pr-px">
        <table
          className="min-w-full border-collapse"
          style={{
            tableLayout: hasWidths ? 'fixed' : undefined,
            width: tableWidth,
          }}
        >
          {hasWidths && (
            <colgroup>
              {renderCols.map((col) => (
                <col key={col.key} style={colWidths[col.key] ? { width: colWidths[col.key] } : undefined} />
              ))}
            </colgroup>
          )}

          <thead>
            <tr className="border-b bg-muted">
              {renderCols.map((col) => {
                const sortable = !!col.sortValue
                const filterable = !!(col.filterValue ?? col.sortValue)
                const showSearch = (col.headerSearch ?? (filterable && !col.numeric))
                const activeSort = sort?.key === col.key
                const hasFilter = !!(filterSets[col.key]?.length)
                const hasSearch = !!(searchText[col.key]?.trim())
                const filterOpen = openFilter === col.key
                return (
                  <th
                    key={col.key}
                    data-column-key={col.key}
                    className={cn(
                      'group relative select-none border-b-0 border-r border-r-border/60 last:border-r-0 px-[14px] py-[7px] text-left text-[11px] font-[600] uppercase tracking-[0.04em] whitespace-nowrap text-muted-foreground',
                      col.numeric && 'text-right',
                      dropKey === col.key &&
                        'before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-primary before:content-[""]',
                      col.headClassName ?? col.className?.replace('max-w-0', ''),
                      col.hideBelow && HIDE_CLASS[col.hideBelow],
                    )}
                    draggable
                    onDragStart={() => { dragKey.current = col.key }}
                    onDragOver={(e) => {
                      e.preventDefault()
                      if (dropKey !== col.key) setDropKey(col.key)
                    }}
                    onDragLeave={() => setDropKey((k) => (k === col.key ? null : k))}
                    onDrop={() => onDrop(col.key)}
                  >
                    <div className={cn('flex items-center gap-[6px]', col.numeric && 'flex-row-reverse')}>
                      {sortable ? (
                        <button
                          type="button"
                          className="inline-flex min-w-0 shrink-0 items-center gap-[4px] hover:text-foreground"
                          onClick={() => toggleSort(col.key)}
                        >
                          <span className="truncate">{col.header}</span>
                          {activeSort ? (
                            sort?.dir === 'asc' ? (
                              <ChevronUp className="size-3 shrink-0 opacity-70" />
                            ) : (
                              <ChevronDown className="size-3 shrink-0 opacity-70" />
                            )
                          ) : (
                            <ChevronsUpDown className="size-3 shrink-0 opacity-30" />
                          )}
                        </button>
                      ) : (
                        <span className="shrink-0 truncate">{col.header}</span>
                      )}

                      {showSearch && (
                        <div className="relative min-w-0 flex-1" onClick={(e) => e.stopPropagation()}>
                          <input
                            className={cn(
                              'h-[22px] w-full min-w-[40px] rounded-[6px] border bg-card px-[7px] text-[11px] font-normal normal-case tracking-normal text-foreground placeholder:text-muted-foreground/70 focus:border-primary focus:outline-none focus:ring-1 focus:ring-ring',
                              hasSearch && 'border-primary/60',
                            )}
                            aria-label={`Search ${String(col.header)}`}
                            placeholder="Search…"
                            value={searchText[col.key] ?? ''}
                            onChange={(e) => setColSearch(col.key, e.target.value, e.currentTarget)}
                            onFocus={(e) => {
                              if (e.currentTarget.value) {
                                const r = e.currentTarget.getBoundingClientRect()
                                setAutocomplete({ key: col.key, width: r.width, ...placeOverlay(r, r.width, 220) })
                              }
                            }}
                            onBlur={() => setAutocomplete((a) => (a?.key === col.key ? null : a))}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') { setAutocomplete(null); return }
                              if (e.key === 'Escape') {
                                // First Escape just closes the suggestions; a second clears the search.
                                if (autocomplete?.key === col.key && acSuggestions.length > 0) { setAutocomplete(null); return }
                                setColSearch(col.key, '', e.currentTarget); (e.currentTarget as HTMLInputElement).blur()
                              }
                            }}
                          />
                        </div>
                      )}

                      {filterable && (
                        <button
                          type="button"
                          data-filter-trigger={col.key}
                          className={cn(
                            'ml-auto flex size-[20px] shrink-0 items-center justify-center rounded-[5px] transition-colors',
                            hasFilter || filterOpen
                              ? 'bg-primary/14 text-primary'
                              : 'text-muted-foreground opacity-30 group-hover:opacity-70 hover:!opacity-100 hover:bg-accent',
                          )}
                          onClick={(e) => {
                            e.stopPropagation()
                            openFilterFor(col.key, e.currentTarget)
                          }}
                          title={`Filter by ${String(col.header)}`}
                        >
                          <ListFilter className="size-3" />
                        </button>
                      )}
                    </div>

                    {/* Resize handle with a visible separator line */}
                    <div
                      className="group/resize absolute top-0 right-0 z-[3] flex h-full w-[9px] cursor-col-resize items-center justify-center"
                      onMouseDown={(e) => onResizeDown(e, col.key)}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="h-[60%] w-[2px] rounded-[2px] bg-border transition-colors group-hover/resize:bg-primary" />
                    </div>
                  </th>
                )
              })}
            </tr>
          </thead>

          <tbody>
            {pageRows.length ? (
              pageRows.map((row) => {
                const rowId = getRowId(row)
                const rowIndex = pageRowIndex.get(rowId) ?? 0
                const group = groupBy?.(row)
                const prev = rowIndex > 0 ? pageRows[rowIndex - 1] : undefined
                const prevGroup = prev ? groupBy?.(prev) : undefined
                const showGroup = groupBy && String(group ?? '') !== String(prevGroup ?? '')
                return (
                  <Fragment key={rowId}>
                    {showGroup ? (
                      <tr className="border-b bg-muted/70">
                        <td
                          colSpan={renderCols.length}
                          className="h-8 px-[14px] text-[11px] font-[650] uppercase tracking-[0.04em] text-muted-foreground"
                        >
                          {group}
                        </td>
                      </tr>
                    ) : null}
                    <tr
                      className={cn(
                        'border-b transition-colors duration-[100ms] last:border-b-0',
                        onRowClick && 'hover:bg-accent/55',
                      )}
                    >
                      {renderCols.map((col) => {
                        const editable = !!col.editOptions && !!onCellEdit
                        const opensDetail =
                          col.key !== SELECT_KEY &&
                          !!onRowClick &&
                          (col.opensDetail || (!hasExplicitDetailCols && !editable))
                        // One real focusable control per row-opening cell: a real
                        // <button> for explicit detail columns (and for the first
                        // implicit one), so the row is reachable by keyboard
                        // (issue #60). A cell that is also editable keeps its
                        // editor-first click, exactly as before.
                        const isDetailTrigger =
                          opensDetail && !editable && (col.opensDetail || col.key === implicitDetailKey)
                        const inFill = fillRangeHas(rowId, col.key)
                        const isEditing = editCell?.rowId === rowId && editCell.key === col.key
                        return (
                          <td
                            key={col.key}
                            data-row-index={rowIndex}
                            onClick={
                              editable
                                ? (e) => {
                                    e.stopPropagation()
                                    openEditorFor(e.currentTarget, rowId, col.key)
                                  }
                                : opensDetail && !isDetailTrigger
                                  ? () => onRowClick(row)
                                  : undefined
                            }
                            onKeyDown={
                              editable
                                ? (e) => {
                                    // Enter/F2 opens the editor on the focused cell.
                                    if (e.key === 'Enter' || e.key === 'F2') {
                                      e.preventDefault()
                                      e.stopPropagation()
                                      openEditorFor(e.currentTarget, rowId, col.key)
                                    }
                                  }
                                : undefined
                            }
                            tabIndex={editable ? 0 : undefined}
                            className={cn(
                              'group/cell relative h-10 overflow-hidden px-[14px] py-0 text-[12.5px] align-middle',
                              col.numeric && 'text-right font-[650] tabular-nums',
                              (opensDetail || editable) && 'cursor-pointer',
                              editable && 'outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                              isEditing && 'bg-primary/10 ring-1 ring-inset ring-primary/40',
                              inFill && 'bg-primary/10 ring-1 ring-inset ring-primary/40',
                              col.className,
                              col.hideBelow && HIDE_CLASS[col.hideBelow],
                            )}
                          >
                            {isDetailTrigger ? (
                              <button
                                type="button"
                                onClick={() => onRowClick(row)}
                                className="block w-full cursor-pointer rounded-[6px] text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
                              >
                                {col.cell(row)}
                              </button>
                            ) : (
                              col.cell(row)
                            )}
                            {/* Fill handle (spreadsheet drag-to-copy) */}
                            {editable && (
                              <span
                                role="button"
                                aria-label="Drag to copy down"
                                title="Drag to copy"
                                tabIndex={0}
                                className="absolute bottom-[3px] right-[3px] z-[2] size-[8px] cursor-crosshair rounded-[2px] border border-card bg-primary opacity-0 transition-opacity group-hover/cell:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                onMouseDown={(e) =>
                                  onFillDown(e, col.key, rowId, String(col.editValue?.(row) ?? ''))
                                }
                                onKeyDown={(e) =>
                                  onFillKeyDown(e, col.key, rowId, String(col.editValue?.(row) ?? ''))
                                }
                                onClick={(e) => e.stopPropagation()}
                              />
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  </Fragment>
                )
              })
            ) : (
              <tr>
                <td
                  colSpan={renderCols.length}
                  className="h-20 text-center text-[12.5px] text-muted-foreground"
                >
                  No rows match the filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {sorted.length > 0 && !externalPagination && (
        <div className="flex items-center justify-between gap-3 border-t px-3 py-2 text-xs text-muted-foreground">
          <span>
            {safePage * effectivePageSize + 1}–{Math.min((safePage + 1) * effectivePageSize, sorted.length)} of{' '}
            {sorted.length.toLocaleString()}
          </span>
          <div className="flex items-center gap-1">
            <label className="mr-1 flex items-center gap-1">
              <span className="sr-only">Rows per page</span>
              <select
                aria-label="Rows per page"
                value={String(rowsPerPage)}
                onChange={(e) => {
                  setRowsPerPage(e.target.value === 'all' ? 'all' : Number(e.target.value))
                  setPage(0)
                }}
                className="rounded-[7px] border bg-background px-[7px] py-[3px] text-xs outline-none focus:border-ring"
              >
                {[50, 100, 250, 500].map((n) => (
                  <option key={n} value={n}>{n} per page</option>
                ))}
                <option value="all">Show all{sorted.length > 500 ? ` (${sorted.length.toLocaleString()})` : ''}</option>
              </select>
            </label>
            <Button
              variant="outline"
              size="sm"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
            >
              Previous
            </Button>
            <span className="px-2">
              {safePage + 1} / {pageCount}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={safePage >= pageCount - 1}
              onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
            >
              Next
            </Button>
          </div>
        </div>
      )}

      {/* Filter popover (set/checkbox filter) */}
      {openFilter && filterPos && (
        <FilterPopover
          ref={filterPopoverRef}
          col={byKey[openFilter]}
          pos={filterPos}
          values={filteredPopoverValues}
          allValues={openFilterValues}
          selected={filterSets[openFilter] ?? []}
          search={filterSearch}
          onSearch={setFilterSearch}
          onToggle={(v) => toggleFilterValue(openFilter, v)}
          onSelectAll={() => selectAllValues(openFilter)}
          onClear={() => clearColFilter(openFilter)}
          onClose={() => setOpenFilter(null)}
        />
      )}

      {/* Header search autocomplete */}
      {autocomplete && acSuggestions.length > 0 && (
        <div
          data-testid="header-autocomplete"
          className="fixed z-50 overflow-y-auto rounded-[9px] border bg-popover p-[4px]"
          style={{
            top: autocomplete.top,
            bottom: autocomplete.bottom,
            left: autocomplete.left,
            maxHeight: autocomplete.maxHeight,
            minWidth: Math.max(autocomplete.width, 140),
            boxShadow: 'var(--shadow-lg)',
          }}
          onPointerDown={(e) => e.preventDefault()}
        >
          {acSuggestions.map((s) => (
            <button
              key={s}
              className="block w-full truncate rounded-[6px] px-[8px] py-[5px] text-left text-[12px] hover:bg-accent"
              onClick={() => {
                setSearchText((prev) => ({ ...prev, [autocomplete.key]: s }))
                setAutocomplete(null)
                setPage(0)
              }}
            >
              {s}
            </button>
          ))}
        </div>
      )}

      {/* Inline cell edit dropdown */}
      {editCell && (() => {
        const col = byKey[editCell.key]
        const row = pageRows.find((r) => getRowId(r) === editCell.rowId)
        if (!col?.editOptions || !row) return null
        const current = String(col.editValue?.(row) ?? '')
        const options = editOptionsFor(col, row)
        const q = editQuery.trim().toLowerCase()
        const filtered = q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options
        const showSearch = options.length > 3 || col.allowCustomEditValue
        const customValue = editQuery.trim()
        const hasExactOption = options.some((o) => o.value.toLowerCase() === customValue.toLowerCase())
        async function pick(value: string) {
          setEditCell(null)
          if (value !== current) await onCellEdit?.(row!, editCell!.key, value)
        }
        return (
          <div
            ref={editDropdownRef}
            className="fixed z-50 flex w-[220px] flex-col overflow-hidden rounded-[10px] border bg-popover p-[5px]"
            style={{
              top: editCell.top,
              bottom: editCell.bottom,
              left: editCell.left,
              maxHeight: editCell.maxHeight,
              boxShadow: 'var(--shadow-lg)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            {showSearch && (
              <input
                autoFocus
                value={editQuery}
                onChange={(e) => setEditQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    if (col.allowCustomEditValue && customValue && !hasExactOption) void pick(customValue)
                    else if (filtered[0]) void pick(filtered[0].value)
                  }
                }}
                placeholder="Search…"
                className="mb-1 w-full rounded-[7px] border bg-background px-[8px] py-[6px] text-[12.5px] outline-none focus:border-ring"
              />
            )}
            <div className="min-h-0 flex-1 overflow-y-auto">
              {col.allowCustomEditValue && customValue && !hasExactOption ? (
                <button
                  className="flex w-full items-center rounded-[7px] px-[8px] py-[6px] text-left text-[12.5px] font-[600] text-primary hover:bg-accent"
                  onClick={() => void pick(customValue)}
                >
                  {col.customEditLabel ?? 'Create'} “{customValue}”
                </button>
              ) : null}
              {filtered.map((opt) => (
                <button
                  key={opt.value}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-[7px] px-[8px] py-[6px] text-left text-[12.5px] hover:bg-accent',
                    opt.value === current && 'font-[600] text-primary',
                  )}
                  onClick={() => void pick(opt.value)}
                >
                  <span className="truncate">{opt.label}</span>
                  {opt.value === current && (
                    <svg className="size-[13px] shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </button>
              ))}
              {filtered.length === 0 && !(col.allowCustomEditValue && customValue) && (
                <div className="px-[8px] py-[6px] text-[12px] text-muted-foreground">No matches</div>
              )}
            </div>
          </div>
        )
      })()}
    </div>
  )
}

function FilterPopover({
  ref,
  col,
  pos,
  values,
  allValues,
  selected,
  search,
  onSearch,
  onToggle,
  onSelectAll,
  onClear,
  onClose,
}: {
  ref: React.Ref<HTMLDivElement>
  col: { filterLabel?: (value: string) => string } | undefined
  pos: OverlayPlacement
  values: string[]
  allValues: string[]
  selected: string[]
  search: string
  onSearch: (s: string) => void
  onToggle: (v: string) => void
  onSelectAll: () => void
  onClear: () => void
  onClose: () => void
}) {
  const searchRef = useRef<HTMLInputElement | null>(null)
  useEffect(() => { searchRef.current?.focus() }, [])

  const allSelected = allValues.length > 0 && allValues.every((v) => selected.includes(v))
  const noneSelected = selected.length === 0

  return (
    <div
      ref={ref}
      className="fixed z-50 flex w-[228px] flex-col overflow-hidden rounded-[11px] border bg-popover"
      style={{
        top: pos.top,
        bottom: pos.bottom,
        left: pos.left,
        maxHeight: pos.maxHeight,
        boxShadow: 'var(--shadow-lg, 0 8px 24px oklch(0 0 0 / 0.14))',
      }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-[6px] border-b px-[10px] py-[8px]">
        <Search className="size-[13px] shrink-0 text-muted-foreground" />
        <input
          ref={searchRef}
          className="flex-1 bg-transparent text-[12.5px] outline-none placeholder:text-muted-foreground"
          placeholder="Search values…"
          value={search}
          onChange={(e) => onSearch(e.target.value)}
        />
        {search && (
          <button onClick={() => onSearch('')} className="text-muted-foreground hover:text-foreground">
            <X className="size-[12px]" />
          </button>
        )}
      </div>

      <div className="flex items-center justify-between border-b px-[10px] py-[6px]">
        <button
          className="text-[11.5px] font-[500] text-primary hover:underline disabled:opacity-40"
          disabled={allSelected}
          onClick={onSelectAll}
        >
          Select all
        </button>
        <button
          className="text-[11.5px] font-[500] text-muted-foreground hover:text-foreground hover:underline disabled:opacity-40"
          disabled={noneSelected}
          onClick={() => { onClear(); onClose() }}
        >
          Clear
        </button>
      </div>

      {values.length === 0 ? (
        <p className="px-[10px] py-[10px] text-center text-[11.5px] text-muted-foreground">
          {allValues.length === 0 ? 'No values in column.' : 'No values match.'}
        </p>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto p-[5px]">
          {values.map((v) => {
            const checked = selected.includes(v)
            const display = col?.filterLabel ? col.filterLabel(v) : v
            return (
              <li key={v}>
                <button
                  className="flex w-full items-center gap-[8px] rounded-[7px] px-[8px] py-[5px] text-left text-[12.5px] hover:bg-accent"
                  onClick={() => onToggle(v)}
                >
                  <span
                    className={cn(
                      'flex size-[15px] shrink-0 items-center justify-center rounded-[4px] border transition-colors',
                      checked
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-muted-foreground/40',
                    )}
                  >
                    {checked && (
                      <svg className="size-[10px]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </span>
                  <span className="flex-1 truncate">{display || <span className="italic text-muted-foreground">(blank)</span>}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {selected.length > 0 && (
        <div className="border-t px-[10px] py-[7px] text-[11.5px] text-muted-foreground">
          {selected.length} of {allValues.length} selected
        </div>
      )}
    </div>
  )
}
