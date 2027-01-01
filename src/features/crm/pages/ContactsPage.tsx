import type { CrmContact } from '@/features/crm/contact'
import { isBuyer } from '../buyerEligibility'
import { BuyerExcelActions } from '../components/BuyerExcelActions'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Contact, UserPlus } from 'lucide-react'
import { AppPage, ListBar } from '@/components/app/AppPage'
import { DataTable, type Column, type EditOption, type CellEditContext } from '@/components/app/DataTable'
import { runBatch } from '@/features/crm/cacheMap'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { ErrorState } from '@/components/app/states'
import { CreateContactDialog } from '@/features/crm/components/CreateContactDialog'
import { CustomerRelationLogo } from '@/features/crm/components/CustomerRelationLogo'
import { useRecordSelection } from '@/features/crm/useRecordSelection'
import { RecordLinkNotice } from '@/features/crm/components/RecordLinkNotice'
import { crmFamilies } from '@/features/crm/queryKeys'
import { fetchContactById } from '@/features/crm/api'
import { ContactDrawer } from '@/features/crm/components/ContactDrawer'
import { changeCustomer, changeDepartment, changeForDisplay, departmentOptions } from '@/features/crm/customerDepartment'
import { useCanEditCustomers } from '@/features/crm/customerEditRights'
import { customerLabel, idOf, relatedName, textOf } from '@/features/crm/format'
import { buildRetailerById, withCurrentCustomer } from '@/features/crm/customerOptions'
import { contactTitleOptions } from '@/features/crm/contactTitles'
import { isSelectableCustomer } from '@/features/crm/customerStatus'
import { NameAvatar } from '@/components/app/NameAvatar'
import {
  listData,
  useAllContactsQuery,
  useContactSegmentCountsQuery,
  useContactSegmentQuery,
  useDepartmentsQuery,
  useCustomerPickerQuery,
  useUpdateContactMutation,
  useCustomerDisplayName,
  useDefunctContactsQuery,
} from '@/features/crm/queries'
import { logError } from '@/lib/errors'

type Segment = 'customer' | 'department' | 'triage' | 'all'



export function ContactsPage() {
  const canEdit = useCanEditCustomers()
  const customerName = useCustomerDisplayName()
  const [query, setQuery] = useState('')
  const [segment, setSegment] = useState<Segment>('customer')
  const [hideDefunct, setHideDefunct] = useState(false)
  // Stable map reference so the filtered-contacts memo deps hold across renders.
  const defunctQuery = useDefunctContactsQuery()
  const defunct = useMemo(() => defunctQuery.data ?? {}, [defunctQuery.data])
  const [creating, setCreating] = useState(false)
  const activeSegment = segment === 'all' ? 'customer' : segment
  const segmentQuery = useContactSegmentQuery(activeSegment, -1, segment !== 'all')
  const allContactsQuery = useAllContactsQuery(-1, segment === 'all')
  const countsQuery = useContactSegmentCountsQuery()
  const retailersQuery = useCustomerPickerQuery(-1)
  const departmentsQuery = useDepartmentsQuery(-1)
  const updateContactMutation = useUpdateContactMutation()
  const activeContactsQuery = segment === 'all' ? allContactsQuery : segmentQuery
  const contacts = listData(activeContactsQuery.data)
  const retailers = listData(retailersQuery.data)
  const departments = listData(departmentsQuery.data)
  const [selected, select, link] = useRecordSelection<CrmContact>('contact', contacts, {
    list: activeContactsQuery,
    family: crmFamilies.ingestedContacts,
    fetchById: fetchContactById,
  })
  const retailerById = useMemo(
    () => buildRetailerById(retailers, contacts.map((b) => (typeof b.retailer === 'object' ? b.retailer : null))),
    [retailers, contacts],
  )
  const customerOptions = useMemo<EditOption[]>(
    () => [
      { value: '', label: 'Unassigned' },
      ...retailers
        .filter((r) => isSelectableCustomer(r.status))
        .map((r) => ({ value: r.id, label: customerLabel(r) })),
    ],
    [retailers],
  )
  // Triage rows also offer reviewed not-a-customer companies (hub status is
  // inactive for those, so they need an explicit carve-out) for classification.
  const triageCustomerOptions = useMemo<EditOption[]>(
    () => [
      { value: '', label: 'Unassigned' },
      ...retailers
        .filter((r) => isSelectableCustomer(r.status) || r.customer_status === 'OTHER')
        .map((r) => ({
          value: r.id,
          label: r.customer_status === 'OTHER' ? `${customerLabel(r)} (Not a customer)` : customerLabel(r),
        })),
    ],
    [retailers],
  )
  const departmentOptionsFor = useMemo(
    () => (b: CrmContact): EditOption[] => {
      return [{ value: '', label: 'Unassigned' }, ...departmentOptions(idOf(b.retailer), departments)]
    },
    [departments],
  )
  const titleOptions = useMemo<EditOption[]>(
    () => contactTitleOptions(contacts.map((b) => b.job_title)),
    [contacts],
  )

  async function editCell(row: CrmContact, key: string, value: string, edit?: CellEditContext) {
    if (key !== 'retailer' && key !== 'department' && key !== 'job_title') return
    let values: Partial<CrmContact> = { [key]: value || null }
    let display = values
    if (key === 'retailer') {
      const change = changeCustomer(row, value, departments)
      values = change
      display = changeForDisplay(change, retailerById, departments)
    } else if (key === 'department') {
      const change = changeDepartment(row, value, departments)
      // A contact's department is stored per customer, so its customer is always
      // sent with it (docs/quirks.md, "Contact relationship edits").
      values = { retailer: row.retailer, ...change }
      display = changeForDisplay(change, retailerById, departments)
    }
    try {
      await updateContactMutation.mutateAsync({ id: row.id, values, display })
    } catch (error) {
      // A bulk edit reports failures once, as a summary, so let the table count them.
      if (edit?.bulk) throw error
      toast.error('Could not save change', { description: logError('ContactsPage.editCell', error) })
    }
  }

  const segCounts = countsQuery.data ?? {
    customer: segment === 'customer' ? contacts.length : 0,
    department: segment === 'department' ? contacts.length : 0,
    triage: segment === 'triage' ? contacts.length : 0,
    all: segment === 'all' ? contacts.length : 0,
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return contacts.filter((b) => {
      if (hideDefunct && defunct[b.id]) return false
      if (q && !textOf(b.name, b.email, b.job_title, customerName(b.retailer), relatedName(b.department)).includes(q)) return false
      return true
    })
  }, [contacts, query, customerName, hideDefunct, defunct])

  // Memoised so DataTable's column-keyed memos (filter, sort, distinct values)
  // survive every keystroke in the search box (issue #46).
  const columns: Column<CrmContact>[] = useMemo(
    () => [
      {
        key: 'name',
        header: 'Contact',
        opensDetail: true,
        sortValue: (b) => b.name?.toLowerCase(),
        filterValue: (b) => b.name,
        cell: (b) => (
          <div className="flex items-center gap-[9px]">
            <NameAvatar name={b.last_name || b.name} size={24} />
            <div className="min-w-0">
              <div className={defunct[b.id] ? 'truncate font-[500] text-muted-foreground line-through' : 'truncate font-[500] text-foreground'}>{b.name}</div>
              {b.email ? (
                <div className="truncate text-[11px] text-muted-foreground">{b.email}</div>
              ) : null}
            </div>
          </div>
        ),
      },
      {
        key: 'defunct',
        header: 'Status',
        hideBelow: 'md',
        headerSearch: false,
        sortValue: (b) => (defunct[b.id] ? 'Defunct' : 'Current'),
        filterValue: (b) => (defunct[b.id] ? 'Defunct' : 'Current'),
        cell: (b) =>
          defunct[b.id] ? (
            <span className="rounded-full bg-destructive/12 px-2 py-[1px] text-[11px] font-[500] text-destructive">
              Defunct
            </span>
          ) : (
            <span className="text-[11px] text-muted-foreground">Current</span>
          ),
      },
      {
        key: 'job_title',
        header: 'Title',
        hideBelow: 'md',
        sortValue: (b) => b.job_title ?? '',
        filterValue: (b) => b.job_title,
        editOptions: titleOptions,
        editValue: (b) => b.job_title,
        allowCustomEditValue: true,
        customEditLabel: 'Create title',
        cell: (b) => <span className="text-muted-foreground">{b.job_title || '—'}</span>,
      },
      {
        key: 'retailer',
        header: 'Customer',
        sortValue: (b) => customerName(b.retailer),
        filterValue: (b) => customerName(b.retailer),
        editOptions: (b) => withCurrentCustomer(isBuyer(b) ? customerOptions : triageCustomerOptions, idOf(b.retailer), retailerById),
        editValue: (b) => idOf(b.retailer),
        cell: (b) => <CustomerRelationLogo value={b.retailer} customerById={retailerById} size={24} variant="token-name" />,
      },
      {
        key: 'department',
        header: 'Department',
        hideBelow: 'lg',
        sortValue: (b) => relatedName(b.department),
        filterValue: (b) => relatedName(b.department),
        editOptions: departmentOptionsFor,
        editValue: (b) => idOf(b.department),
        cell: (b) => <span className="text-muted-foreground">{relatedName(b.department)}</span>,
      },
    ],
    [defunct, customerName, titleOptions, customerOptions, triageCustomerOptions, departmentOptionsFor, retailerById],
  )

  return (
    <AppPage
      listBar={
        <ListBar
          title="Contacts"
          subtitle="Customer contacts and contacts awaiting review"
          count={filtered.length}
          search={query}
          onSearch={setQuery}
          searchPlaceholder="Search name, email, title…"
          actions={
            <>
              <BuyerExcelActions />
              {canEdit ? (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <UserPlus className="size-[13px]" /> Add contact
                </Button>
              ) : null}
              <label className="flex cursor-pointer select-none items-center gap-1.5 text-[12px] text-muted-foreground">
                <input type="checkbox" checked={hideDefunct} onChange={(e) => setHideDefunct(e.target.checked)} />
                Hide defunct
              </label>
            </>
          }
          segments={
            <Tabs value={segment} onValueChange={(v) => setSegment(v as Segment)}>
              <TabsList>
                {([
                  { id: 'customer', label: 'Cust Contacts', count: segCounts.customer },
                  { id: 'department', label: 'Dept. Contacts', count: segCounts.department },
                  { id: 'triage', label: 'Triage', count: segCounts.triage },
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
      <RecordLinkNotice link={link} />
      {activeContactsQuery.isError ? (
        <ErrorState onRetry={() => void activeContactsQuery.refetch()} />
      ) : (
        <DataTable
          resetKey={JSON.stringify([segment, query, hideDefunct])}
          rows={filtered}
          columns={columns}
          getRowId={(b) => b.id}
          onRowClick={(b) => select(b)}
          onCellEdit={canEdit ? editCell : undefined}
          runBulk={runBatch}
          selectable={canEdit}
          loading={activeContactsQuery.isPending || retailersQuery.isPending || departmentsQuery.isPending}
          emptyIcon={<Contact className="size-5" />}
          emptyTitle={segment === 'triage' ? 'Triage queue is clear' : 'No contacts match'}
          emptyDescription={
            segment === 'triage'
              ? 'No contacts are missing customer and department links.'
              : 'Adjust your search or column filters.'
          }
          initialSort={{ key: 'name', dir: 'asc' }}
        />
      )}
      <ContactDrawer row={selected} onClose={() => select(null)} />
      <CreateContactDialog open={creating} onClose={() => setCreating(false)} />
    </AppPage>
  )
}
