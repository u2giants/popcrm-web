import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { CalendarDays } from 'lucide-react'
import { AppPage, ListBar } from '@/components/app/AppPage'
import { DataTable, type Column, type EditOption, type CellEditContext } from '@/components/app/DataTable'
import { runBatch } from '@/features/crm/cacheMap'
import { ErrorState } from '@/components/app/states'
import { CustomerRelationLogo } from '@/features/crm/components/CustomerRelationLogo'
import { RelationLabel } from '@/features/crm/components/RelationLabel'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useRecordSelection } from '@/features/crm/useRecordSelection'
import { RecordLinkNotice } from '@/features/crm/components/RecordLinkNotice'
import { crmFamilies } from '@/features/crm/queryKeys'
import { MeetingDrawer } from '@/features/crm/components/MeetingDrawer'
import { UnsureMeetings } from '@/features/crm/components/UnsureMeetings'
import { changeCustomer, changeDepartment, changeForDisplay, departmentOptions } from '@/features/crm/customerDepartment'
import { formatDate, idOf, label, relatedName, textOf } from '@/features/crm/format'
import { customerEditOptions, withCurrentCustomer, buildRetailerById } from '@/features/crm/customerOptions'
import { StatusBadge } from '@/components/app/StatusBadge'
import {
  listData,
  useDepartmentsQuery,
  useAllContactsQuery,
  useCustomerPickerQuery,
  useMeetingsQuery,
  useUnsureMeetingsQuery,
  useUpdateMeetingMutation,
  useCustomerDisplayName,
} from '@/features/crm/queries'
import { logError } from '@/lib/errors'
import type { CrmMeetingNote, Retailer } from '@/lib/types'

type Segment = 'customers' | 'triage' | 'dismissed' | 'all' | 'unsure'

// Derive the linked customer's customer_status for segment filtering.
// No linked customer → treat as triage (system unsure).
function acctStatusOf(m: CrmMeetingNote): string {
  const r = m.retailer
  if (!r || typeof r === 'string') return 'UNASSIGNED'
  return (r as Retailer).customer_status || 'UNASSIGNED'
}

export function MeetingsPage() {
  const customerName = useCustomerDisplayName()
  const meetingsQuery = useMeetingsQuery(-1)
  const unsureQuery = useUnsureMeetingsQuery()
  const retailersQuery = useCustomerPickerQuery(-1)
  const departmentsQuery = useDepartmentsQuery(-1)
  const contactsQuery = useAllContactsQuery(-1)
  const updateMeetingMutation = useUpdateMeetingMutation()
  const meetings = listData(meetingsQuery.data)
  const retailers = listData(retailersQuery.data)
  const departments = listData(departmentsQuery.data)
  const contacts = listData(contactsQuery.data)
  const [query, setQuery] = useState('')
  const [segment, setSegment] = useState<Segment>('customers')
  const [selected, select, link] = useRecordSelection<CrmMeetingNote>('meeting', meetings, {
    list: meetingsQuery,
    family: crmFamilies.meetings,
  })
  const retailerById = useMemo(
    () => buildRetailerById(retailers, meetings.map((m) => (typeof m.retailer === 'object' ? m.retailer : null))),
    [retailers, meetings],
  )
  const contactById = useMemo(() => new Map(contacts.map((b) => [b.id, b])), [contacts])
  const customerOptions = useMemo<EditOption[]>(
    () => customerEditOptions(retailers),
    [retailers],
  )
  // A meeting's department must belong to its customer: scope the edit list
  // per row (ContactsPage pattern). Rows without a customer see every
  // department so triage can still set one.
  const departmentOptionsFor = useMemo(
    () => (m: CrmMeetingNote): EditOption[] => {
      return [{ value: '', label: 'Unassigned' }, ...departmentOptions(idOf(m.retailer), departments)]
    },
    [departments],
  )
  const allContactOptions = useMemo<EditOption[]>(
    () => [{ value: '', label: 'Unassigned' }, ...contacts.map((b) => ({ value: b.id, label: b.name }))],
    [contacts],
  )
  // The table never waits for contacts (#120). Until they arrive the picker's
  // only entry is a notice carrying the row's current value, which the table
  // treats as no change, so nothing can be saved or cleared by mistake.
  const contactNotice = contactsQuery.data
    ? null
    : contactsQuery.isError ? 'Contacts could not be loaded' : 'Loading contacts…'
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
    if (key !== 'retailer' && key !== 'department' && key !== 'contact' && key !== 'source') return
    let values: Partial<CrmMeetingNote> = { [key]: value || null }
    let display = values
    if (key === 'retailer' || key === 'department') {
      const change = key === 'retailer' ? changeCustomer(row, value, departments) : changeDepartment(row, value, departments)
      values = change
      display = changeForDisplay(change, retailerById, departments)
    } else if (key === 'contact') {
      display = { contact: contactById.get(value) ?? null }
    }
    try {
      await updateMeetingMutation.mutateAsync({ id: row.id, values, display })
    } catch (error) {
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
          count={segment === 'unsure' ? undefined : filtered.length}
          search={query}
          onSearch={setQuery}
          searchPlaceholder={segment === 'unsure' ? 'Search title, participants, reason…' : 'Search title, participants, summary…'}
          segments={
            <Tabs value={segment} onValueChange={(v) => setSegment(v as Segment)}>
              <TabsList>
                {([
                  { id: 'customers', label: 'Customers', count: segCounts.customers },
                  { id: 'triage', label: 'Triage', count: segCounts.triage },
                  { id: 'dismissed', label: 'Not a customer', count: segCounts.dismissed },
                  { id: 'all', label: 'All', count: segCounts.all },
                  { id: 'unsure', label: 'Unsure', count: unsureQuery.data?.total },
                ] as { id: Segment; label: string; count?: number }[]).map((s) => (
                  <TabsTrigger key={s.id} value={s.id} className="gap-1.5">
                    {s.label}
                    {s.count !== undefined ? (
                      <span className="rounded-full bg-muted-foreground/15 px-1.5 text-[11px] tabular-nums">
                        {s.count.toLocaleString()}
                      </span>
                    ) : null}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          }
        />
      }
    >
      <RecordLinkNotice link={link} />
      {segment === 'unsure' ? (
        <UnsureMeetings search={query} />
      ) : meetingsQuery.isError ? (
        <ErrorState onRetry={() => void meetingsQuery.refetch()} />
      ) : (
        <DataTable
          resetKey={JSON.stringify([segment, query])}
          rows={filtered}
          columns={columns}
          getRowId={(m) => m.id}
          onRowClick={(m) => select(m)}
          onCellEdit={editCell}
          runBulk={runBatch}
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
