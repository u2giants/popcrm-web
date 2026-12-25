import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useQueryClient } from '@tanstack/react-query'
import { CalendarDays } from 'lucide-react'
import { AppPage, ListBar } from '@/components/app/AppPage'
import { DataTable, type Column, type EditOption, type CellEditContext } from '@/components/app/DataTable'
import { ErrorState } from '@/components/app/states'
import { CustomerRelationLogo } from '@/features/crm/components/CustomerRelationLogo'
import { RelationLabel } from '@/features/crm/components/RelationLabel'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useRecordSelection } from '@/features/crm/useRecordSelection'
import { MeetingDrawer } from '@/features/crm/components/MeetingDrawer'
import { formatDate, idOf, label, relatedName, textOf } from '@/features/crm/format'
import { customerEditOptions, withCurrentCustomer, buildRetailerById } from '@/features/crm/pages/_shared'
import { StatusBadge } from '@/components/app/StatusBadge'
import {
  crmKeys,
  listData,
  useDepartmentsQuery,
  useAllContactsQuery,
  useCustomerPickerQuery,
  useMeetingsQuery,
  useUpdateMeetingMutation,
  useCustomerDisplayName,
} from '@/features/crm/queries'
import { logError } from '@/lib/errors'
import type { CrmMeetingNote, Retailer } from '@/lib/types'

type Segment = 'customers' | 'triage' | 'dismissed' | 'all'

// Derive the linked customer's customer_status for segment filtering.
// No linked customer → treat as triage (system unsure).
function acctStatusOf(m: CrmMeetingNote): string {
  const r = m.retailer
  if (!r || typeof r === 'string') return 'UNASSIGNED'
  return (r as Retailer).customer_status || 'UNASSIGNED'
}

export function MeetingsPage() {
  const customerName = useCustomerDisplayName()
  const queryClient = useQueryClient()
  const meetingsQuery = useMeetingsQuery(-1)
  const retailersQuery = useCustomerPickerQuery(-1)
  const departmentsQuery = useDepartmentsQuery(-1)
  const buyersQuery = useAllContactsQuery(-1)
  const updateMeetingMutation = useUpdateMeetingMutation()
  const meetings = listData(meetingsQuery.data)
  const retailers = listData(retailersQuery.data)
  const departments = listData(departmentsQuery.data)
  const buyers = listData(buyersQuery.data)
  const [query, setQuery] = useState('')
  const [segment, setSegment] = useState<Segment>('customers')
  const [selected, select] = useRecordSelection<CrmMeetingNote>('meeting', meetings)
  const retailerById = useMemo(
    () => buildRetailerById(retailers, meetings.map((m) => (typeof m.retailer === 'object' ? m.retailer : null))),
    [retailers, meetings],
  )
  const departmentById = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments])
  const buyerById = useMemo(() => new Map(buyers.map((b) => [b.id, b])), [buyers])
  const customerOptions = useMemo<EditOption[]>(
    () => customerEditOptions(retailers),
    [retailers],
  )
  // A meeting's department must belong to its customer: scope the edit list
  // per row (ContactsPage pattern). Rows without a customer see every
  // department so triage can still set one.
  const departmentOptionsFor = useMemo(
    () => (m: CrmMeetingNote): EditOption[] => {
      const customerId = idOf(m.retailer)
      return [
        { value: '', label: 'Unassigned' },
        ...departments
          .filter((d) => !customerId || idOf(d.retailer) === customerId)
          .map((d) => ({ value: d.id, label: d.name })),
      ]
    },
    [departments],
  )
  const allContactOptions = useMemo<EditOption[]>(
    () => [{ value: '', label: 'Unassigned' }, ...buyers.map((b) => ({ value: b.id, label: b.name }))],
    [buyers],
  )
  // The table never waits for contacts (#120). Until they arrive the picker's
  // only entry is a notice carrying the row's current value, which the table
  // treats as no change, so nothing can be saved or cleared by mistake.
  const contactNotice = buyersQuery.data
    ? null
    : buyersQuery.isError ? 'Contacts could not be loaded' : 'Loading contacts…'
  const contactOptions = contactNotice
    ? (m: CrmMeetingNote): EditOption[] => [{ value: idOf(m.contact), label: contactNotice }]
    : allContactOptions
  const sourceOptions = useMemo<EditOption[]>(
    () => [
      { value: '', label: 'Unspecified' },
      ...Array.from(new Set(meetings.map((m) => m.source).filter(Boolean) as string[]))
        .sort((a, b) => label(a).localeCompare(label(b)))
        .map((v) => ({ value: v, label: label(v) })),
    ],
    [meetings],
  )

  async function editCell(row: CrmMeetingNote, key: string, value: string, edit?: CellEditContext) {
    const prev = (row as unknown as Record<string, unknown>)[key]
    const nextValue = value || null
    const expanded =
      key === 'retailer'
        ? retailerById.get(value) ?? null
        : key === 'department'
          ? departmentById.get(value) ?? null
          : key === 'contact'
            ? buyerById.get(value) ?? null
            : nextValue
    // When the customer changes, drop any department that no longer belongs to it.
    const clearStaleDepartment =
      key === 'retailer' &&
      idOf(row.department) !== '' &&
      idOf(departmentById.get(idOf(row.department))?.retailer) !== value
    const patch: Partial<CrmMeetingNote> = clearStaleDepartment
      ? ({ [key]: nextValue, department: null } as Partial<CrmMeetingNote>)
      : ({ [key]: nextValue } as Partial<CrmMeetingNote>)
    queryClient.setQueryData<CrmMeetingNote[]>(crmKeys.meetings(-1), (rows = []) =>
      rows.map((m) =>
        m.id === row.id
          ? { ...m, [key]: expanded, ...(clearStaleDepartment ? { department: null } : {}) }
          : m,
      ),
    )
    try {
      await updateMeetingMutation.mutateAsync({ id: row.id, values: patch })
    } catch (error) {
      queryClient.setQueryData<CrmMeetingNote[]>(crmKeys.meetings(-1), (rows = []) =>
        rows.map((m) =>
          m.id === row.id
            ? { ...m, [key]: prev, ...(clearStaleDepartment ? { department: row.department } : {}) }
            : m,
        ),
      )
      // A bulk edit reports failures once, as a summary, so let the table count them.
      if (edit?.bulk) throw error
      toast.error('Could not save change', { description: logError('MeetingsPage.editCell', error) })
    }
  }

  const segCounts = useMemo(() => {
    let customers = 0
    let triage = 0
    let dismissed = 0
    for (const m of meetings) {
      const s = acctStatusOf(m)
      if (s === 'OTHER') dismissed++
      else if (s === 'UNASSIGNED') triage++
      else customers++
    }
    return { customers, triage, dismissed, all: meetings.length }
  }, [meetings])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return meetings.filter((m) => {
      const s = acctStatusOf(m)
      if (segment === 'customers' && (s === 'OTHER' || s === 'UNASSIGNED')) return false
      if (segment === 'triage' && s !== 'UNASSIGNED') return false
      if (segment === 'dismissed' && s !== 'OTHER') return false
      if (q && !textOf(m.name, m.participants, m.summary, customerName(m.retailer), relatedName(m.contact)).includes(q)) return false
      return true
    })
  }, [meetings, query, segment, customerName])

  const columns: Column<CrmMeetingNote>[] = [
    {
      key: 'date',
      header: 'Date',
      opensDetail: true,
      sortValue: (m) => m.date ?? '',
      filterValue: (m) => m.date,
      className: 'text-muted-foreground',
      cell: (m) => formatDate(m.date),
    },
    {
      key: 'name',
      header: 'Meeting',
      opensDetail: true,
      sortValue: (m) => m.name?.toLowerCase() ?? '',
      filterValue: (m) => m.name,
      className: 'w-full max-w-0',
      cell: (m) => (
        <div className="min-w-0">
          <div className="truncate font-medium text-foreground">{m.name || 'Meeting'}</div>
          <div className="truncate text-xs text-muted-foreground">{m.summary || m.participants}</div>
        </div>
      ),
    },
    {
      key: 'retailer',
      header: 'Customer',
      hideBelow: 'md',
      sortValue: (m) => customerName(m.retailer),
      filterValue: (m) => customerName(m.retailer),
      editOptions: (m) => withCurrentCustomer(customerOptions, idOf(m.retailer), retailerById),
      editValue: (m) => idOf(m.retailer),
      cell: (m) => <CustomerRelationLogo value={m.retailer} customerById={retailerById} size={24} variant="token-name" />,
    },
    {
      key: 'contact',
      header: 'Contact',
      hideBelow: 'lg',
      sortValue: (m) => relatedName(m.contact),
      filterValue: (m) => relatedName(m.contact),
      editOptions: contactOptions,
      editValue: (m) => idOf(m.contact),
      cell: (m) => <RelationLabel value={m.contact} />,
    },
    {
      key: 'department',
      header: 'Department',
      hideBelow: 'lg',
      sortValue: (m) => relatedName(m.department),
      filterValue: (m) => relatedName(m.department),
      editOptions: departmentOptionsFor,
      editValue: (m) => idOf(m.department),
      cell: (m) => <RelationLabel value={m.department} />,
    },
    {
      key: 'source',
      header: 'Source',
      hideBelow: 'lg',
      sortValue: (m) => m.source ?? '',
      filterValue: (m) => label(m.source),
      editOptions: sourceOptions,
      editValue: (m) => m.source,
      cell: (m) => m.source ? <StatusBadge tone="neutral" dot={false}>{label(m.source)}</StatusBadge> : '—',
    },
  ]

  return (
    <AppPage
      listBar={
        <ListBar
          title="Meetings"
          subtitle="Fireflies and imported meeting notes"
          count={filtered.length}
          search={query}
          onSearch={setQuery}
          searchPlaceholder="Search title, participants, summary…"
          segments={
            <Tabs value={segment} onValueChange={(v) => setSegment(v as Segment)}>
              <TabsList>
                {([
                  { id: 'customers', label: 'Customers', count: segCounts.customers },
                  { id: 'triage', label: 'Triage', count: segCounts.triage },
                  { id: 'dismissed', label: 'Not a customer', count: segCounts.dismissed },
                  { id: 'all', label: 'All', count: segCounts.all },
                ] as { id: Segment; label: string; count: number }[]).map((s) => (
                  <TabsTrigger key={s.id} value={s.id} className="gap-1.5">
                    {s.label}
                    <span className="rounded-full bg-muted-foreground/15 px-1.5 text-[11px] tabular-nums">
                      {s.count.toLocaleString()}
                    </span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          }
        />
      }
    >
      {meetingsQuery.isError ? (
        <ErrorState onRetry={() => void meetingsQuery.refetch()} />
      ) : (
        <DataTable
          rows={filtered}
          columns={columns}
          getRowId={(m) => m.id}
          onRowClick={(m) => select(m)}
          onCellEdit={editCell}
          selectable
          loading={meetingsQuery.isPending || retailersQuery.isPending || departmentsQuery.isPending}
          emptyIcon={<CalendarDays className="size-5" />}
          emptyTitle={segment === 'triage' ? 'Triage queue is clear' : 'No meetings match'}
          emptyDescription={
            segment === 'triage'
              ? 'No meetings linked to unclassified customers.'
              : 'Adjust your search or column filters.'
          }
          initialSort={{ key: 'date', dir: 'desc' }}
        />
      )}
      <MeetingDrawer row={selected} onClose={() => select(null)} />
    </AppPage>
  )
}
