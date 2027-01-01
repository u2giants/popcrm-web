import { useMemo, useRef, useState } from 'react'
import { Building2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { planDepartmentImport } from '@/features/crm/departmentImport'
import { toast } from 'sonner'
import { AppPage, ListBar } from '@/components/app/AppPage'
import { DataTable, type Column, type EditOption, type CellEditContext } from '@/components/app/DataTable'
import { runBatch } from '@/features/crm/cacheMap'
import { writeRows } from '@/components/app/writeRows'
import { ErrorState } from '@/components/app/states'
import { RelationLabel } from '@/features/crm/components/RelationLabel'
import { CustomerRelationLogo } from '@/features/crm/components/CustomerRelationLogo'
import { useRecordSelection } from '@/features/crm/useRecordSelection'
import { RecordLinkNotice } from '@/features/crm/components/RecordLinkNotice'
import { crmFamilies } from '@/features/crm/queryKeys'
import { DepartmentDrawer } from '@/features/crm/components/DepartmentDrawer'
import { useCanEditDepartmentsAndPrograms } from '@/features/crm/customerEditRights'
import { idOf, label, relatedName, textOf } from '@/features/crm/format'
import { StatusBadge } from '@/components/app/StatusBadge'
import { listData, useCustomerPickerQuery, useDepartmentsQuery, useAllContactsQuery, useUpdateDepartmentMutation, useCreateDepartmentMutation,
  useCustomerDisplayName,
} from '@/features/crm/queries'
import { buildCustomerById, customerEditOptions } from '@/features/crm/customerOptions'
import { logError } from '@/lib/errors'
import type { CrmDepartment } from '@/lib/types'

// Same limit as a bulk edit in DataTable.
const IMPORT_CONCURRENCY = 6

export function DepartmentsPage() {
  const customerName = useCustomerDisplayName()
  const departmentsQuery = useDepartmentsQuery(-1)
  const customersQuery = useCustomerPickerQuery(-1)
  const departments = listData(departmentsQuery.data)
  const customers = listData(customersQuery.data)
  const contacts = listData(useAllContactsQuery(-1).data)
  const updateDepartment = useUpdateDepartmentMutation()
  const createDepartment = useCreateDepartmentMutation()
  const canEdit = useCanEditDepartmentsAndPrograms()
  const fileInput = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, select, link] = useRecordSelection<CrmDepartment>('department', departments, {
    list: departmentsQuery,
    family: crmFamilies.departments,
  })
  const customerById = useMemo(() => buildCustomerById(customers), [customers])
  const customerOptions = useMemo<EditOption[]>(() => customerEditOptions(customers), [customers])
  const categoryOptions = useMemo<EditOption[]>(() => distinctEditOptions(departments.map((d) => d.category)), [departments])
  const divisionOptions = useMemo<EditOption[]>(() => distinctEditOptions(departments.map((d) => d.division)), [departments])

  function contactOptionsFor(row: CrmDepartment): EditOption[] {
    const customerId = idOf(row.customer)
    return [
      { value: '', label: 'Unassigned' },
      ...contacts
        .filter((contact) => idOf(contact.customer) === customerId)
        .map((contact) => ({ value: contact.id, label: contact.name || contact.email || 'Unnamed contact' }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ]
  }

  async function editCell(row: CrmDepartment, key: string, value: string, edit?: CellEditContext) {
    if (key !== 'customer' && key !== 'primary_contact' && key !== 'category' && key !== 'division') return
    const values: Partial<CrmDepartment> = { [key]: value || null }
    if (key === 'customer') {
      const currentContact = contacts.find((contact) => contact.id === idOf(row.primary_contact))
      if (currentContact && idOf(currentContact.customer) !== value) values.primary_contact = null
    }
    try {
      await updateDepartment.mutateAsync({ id: row.id, values })
    } catch (error) {
      // A bulk edit reports failures once, as a summary, so let the table count them.
      if (edit?.bulk) throw error
      toast.error('Could not update department', { description: logError('DepartmentsPage.editCell', error) })
    }
  }

  async function importCsv(file: File) {
    setImporting(true)
    try {
      const plan = planDepartmentImport(
        await file.text(),
        customers.map((r) => ({ id: r.id, name: r.name, display_name: r.display_name })),
        departments.map((d) => ({ customerId: idOf(d.customer) || null, name: d.name })),
      )
      // One bad row must not discard the rest: create every department
      // independently and report what actually happened (#58). Only a few are
      // sent at a time, so a large file cannot overload the database (#116).
      const result = await runBatch(() => writeRows(
        plan.toCreate,
        async (item) => {
          await createDepartment.mutateAsync({ name: item.name, customer: item.customerId, active: true })
        },
        { concurrency: IMPORT_CONCURRENCY },
      ))
      const failed = result.failed.length
      const created = result.saved.length
      const notes: string[] = []
      if (plan.unmatchedCustomers.length) {
        notes.push(`Customers not found or matched more than one: ${plan.unmatchedCustomers.join(', ')}`)
      }
      if (failed) notes.push(`${failed} of ${plan.toCreate.length} departments failed; only the saved ones appear below.`)
      const description = notes.join(' · ') || undefined
      if (failed) {
        toast.warning(`Added ${created} of ${plan.toCreate.length} departments (${plan.existing} already existed)`, {
          description,
          duration: 20_000,
        })
      } else {
        toast.success(`Added ${created} departments (${plan.existing} already existed)`, {
          description,
          duration: description ? 20_000 : undefined,
        })
      }
    } catch (error) {
      toast.error('Department import failed', { description: logError('DepartmentsPage.importCsv', error) })
    } finally {
      setImporting(false)
      if (fileInput.current) fileInput.current.value = ''
      // The list must reflect what actually saved even when rows failed.
      void departmentsQuery.refetch()
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return departments
      .filter(
        (d) =>
          !q ||
          textOf(d.name, d.category, d.division, customerName(d.customer), relatedName(d.primary_contact)).includes(q),
      )
      .sort((a, b) => {
        const customer = customerName(a.customer).localeCompare(customerName(b.customer))
        if (customer) return customer
        return (a.name || '').localeCompare(b.name || '')
      })
  }, [departments, query, customerName])

  const columns: Column<CrmDepartment>[] = [
    {
      key: 'customer',
      header: 'Customer',
      sortValue: (d) => customerName(d.customer),
      filterValue: (d) => customerName(d.customer),
      editOptions: customerOptions,
      editValue: (d) => idOf(d.customer),
      cell: (d) => <CustomerRelationLogo value={d.customer} customerById={customerById} size={24} variant="token-name" />,
    },
    {
      // Not editable here: an editable cell opens its editor instead of the
      // panel. Renaming is in the panel.
      key: 'name',
      header: 'Department',
      opensDetail: true,
      sortValue: (d) => d.name?.toLowerCase() ?? '',
      filterValue: (d) => d.name,
      className: 'w-full max-w-0',
      cell: (d) => <span className="font-[500] text-foreground">{d.name || 'Untitled department'}</span>,
    },
    {
      key: 'primary_contact',
      header: 'Primary contact',
      hideBelow: 'lg',
      sortValue: (d) => relatedName(d.primary_contact),
      filterValue: (d) => relatedName(d.primary_contact),
      editOptions: contactOptionsFor,
      editValue: (d) => idOf(d.primary_contact),
      cell: (d) => <RelationLabel value={d.primary_contact} />,
    },
    {
      key: 'category',
      header: 'Category',
      hideBelow: 'lg',
      sortValue: (d) => d.category ?? '',
      filterValue: (d) => label(d.category),
      editOptions: categoryOptions,
      editValue: (d) => d.category ?? '',
      allowCustomEditValue: true,
      customEditLabel: 'Add category',
      cell: (d) => d.category ? <StatusBadge tone="neutral" dot={false}>{label(d.category)}</StatusBadge> : '—',
    },
    {
      key: 'division',
      header: 'Division',
      hideBelow: 'xl',
      sortValue: (d) => d.division ?? '',
      filterValue: (d) => label(d.division),
      editOptions: divisionOptions,
      editValue: (d) => d.division ?? '',
      allowCustomEditValue: true,
      customEditLabel: 'Add division',
      cell: (d) => d.division ? label(d.division) : '—',
    },
  ]

  return (
    <AppPage
      listBar={
        <ListBar
          title="Departments"
          subtitle="Customer departments"
          count={filtered.length}
          search={query}
          onSearch={setQuery}
          searchPlaceholder="Search department, customer, contact…"
          actions={canEdit ? (
            <>
              <input ref={fileInput} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importCsv(f) }} />
              <Button variant="outline" size="sm" disabled={importing || departmentsQuery.isPending || customersQuery.isPending} onClick={() => fileInput.current?.click()}>
                <Upload className="size-4" /> {importing ? 'Importing…' : 'Import CSV'}
              </Button>
            </>
          ) : null}
        />
      }
    >
      <RecordLinkNotice link={link} />
      {departmentsQuery.isError ? (
        <ErrorState onRetry={() => void departmentsQuery.refetch()} />
      ) : (
        <DataTable
          resetKey={query}
          rows={filtered}
          columns={columns}
          getRowId={(d) => d.id}
          onRowClick={(d) => select(d)}
          onCellEdit={canEdit ? editCell : undefined}
          runBulk={runBatch}
          selectable={canEdit}
          loading={departmentsQuery.isPending}
          groupBy={(d) => customerName(d.customer)}
          emptyIcon={<Building2 className="size-5" />}
          emptyTitle="No departments match"
          emptyDescription="Adjust your search or column filters."
          initialSort={{ key: 'customer', dir: 'asc' }}
        />
      )}
      <DepartmentDrawer row={selected} departments={departments} onClose={() => select(null)} />
    </AppPage>
  )
}

function distinctEditOptions(values: (string | null)[]): EditOption[] {
  const valuesOnly = Array.from(new Set(values.map((value) => value?.trim()).filter(Boolean) as string[]))
    .sort((a, b) => label(a).localeCompare(label(b)))
    .map((value) => ({ value, label: label(value) }))
  return [{ value: '', label: 'Unassigned' }, ...valuesOnly]
}
