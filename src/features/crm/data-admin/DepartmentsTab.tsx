import { useMemo, useState } from 'react'
import { Database, Plus, Save, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { SectionHeader } from '@/components/app/AppPage'
import { Combobox, type ComboOption } from '@/components/app/Combobox'
import { DataTable, type Column } from '@/components/app/DataTable'
import { ErrorState } from '@/components/app/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { DepartmentInUseError, departmentUseSummary } from '@/features/crm/api'
import { ConfirmDeleteDialog } from '@/components/app/ConfirmDeleteDialog'
import { CustomerRelationLogo } from '@/features/crm/components/CustomerRelationLogo'
import { idOf, label, relatedName } from '@/features/crm/format'
import { buildCustomerById, customerPickerOptions } from '@/features/crm/customerOptions'
import {
  listData,
  useAllContactsQuery,
  useCreateDepartmentMutation,
  useCustomerPickerQuery,
  useDeleteDepartmentMutation,
  useDepartmentsQuery,
  useUpdateDepartmentMutation,
} from '@/features/crm/queries'
import { logError } from '@/lib/errors'
import type { CrmDepartment } from '@/lib/types'

interface DepartmentForm {
  id: string
  name: string
  retailer: string
  primary_contact: string
  category: string
  division: string
}

function departmentForm(row?: CrmDepartment): DepartmentForm {
  return {
    id: row?.id ?? '',
    name: row?.name ?? '',
    retailer: idOf(row?.retailer),
    primary_contact: idOf(row?.primary_contact),
    category: row?.category ?? '',
    division: row?.division ?? '',
  }
}

export function DepartmentsTab({ active }: { active: boolean }) {
  const [departmentDraft, setDepartmentDraft] = useState<DepartmentForm>(() => departmentForm())
  const [confirmingDepartmentDelete, setConfirmingDepartmentDelete] = useState(false)
  const [contactPickerUsed, setContactPickerUsed] = useState(false)
  const createDepartment = useCreateDepartmentMutation()
  const updateDepartment = useUpdateDepartmentMutation()
  const deleteDepartmentMutation = useDeleteDepartmentMutation()
  const busy = createDepartment.isPending || updateDepartment.isPending || deleteDepartmentMutation.isPending
  const departmentsQuery = useDepartmentsQuery(-1)
  const customersQuery = useCustomerPickerQuery(-1)
  // Loading the directory or switching straight to another tool needs no contact list.
  const loadContacts = active && (contactPickerUsed || !!departmentDraft.primary_contact)
  const contactsQuery = useAllContactsQuery(-1, loadContacts)
  const contacts = listData(contactsQuery.data)
  const departments = listData(departmentsQuery.data)
  const customers = listData(customersQuery.data)
  const loading = departmentsQuery.isPending || customersQuery.isPending
  const selectedDepartment = departments.find((d) => d.id === departmentDraft.id)

  const customerOptions = useMemo<ComboOption[]>(
    () => customerPickerOptions(customers, departmentDraft.retailer, (r) => (r.customer_status ? label(r.customer_status) : undefined)),
    [customers, departmentDraft.retailer],
  )
  const customerById = useMemo(() => buildCustomerById(customers), [customers])
  const customerName = useMemo(() => (value: CrmDepartment['retailer']) =>
    relatedName(customerById.get(idOf(value)) ?? value), [customerById])

  // A department's primary contact must belong to its customer: once the form
  // names a customer, the contact picker only offers that customer's contacts
  // (same rule as DepartmentsPage inline edits). No customer set = every contact.
  const contactOptions = useMemo<ComboOption[]>(
    () =>
      contacts
        .filter((b) => !departmentDraft.retailer || idOf(b.retailer) === departmentDraft.retailer)
        .map((b) => ({ value: b.id, label: b.name, hint: customerName(b.retailer) })),
    [contacts, customerName, departmentDraft.retailer],
  )
  const departmentColumns = useMemo<Column<CrmDepartment>[]>(() => [
    {
      key: 'name',
      header: 'Department',
      opensDetail: true,
      sortValue: (d) => d.name?.toLowerCase() ?? '',
      filterValue: (d) => d.name,
      cell: (d) => <span className="font-medium text-foreground">{d.name || 'Untitled department'}</span>,
    },
    {
      key: 'retailer',
      header: 'Customer',
      sortValue: (d) => customerName(d.retailer),
      filterValue: (d) => customerName(d.retailer),
      cell: (d) => <CustomerRelationLogo value={d.retailer} customerById={customerById} size={24} variant="token-name" />,
    },
    {
      key: 'primary_contact',
      header: 'Primary contact',
      hideBelow: 'lg',
      sortValue: (d) => relatedName(d.primary_contact),
      filterValue: (d) => relatedName(d.primary_contact),
      cell: (d) => <span className="text-muted-foreground">{relatedName(d.primary_contact)}</span>,
    },
    {
      key: 'division',
      header: 'Division',
      hideBelow: 'md',
      sortValue: (d) => d.division ?? '',
      filterValue: (d) => label(d.division),
      cell: (d) => d.division ? <Badge variant="outline">{label(d.division)}</Badge> : '—',
    },
  ], [customerName, customerById])

  function editDepartment(row: CrmDepartment) {
    setDepartmentDraft(departmentForm(row))
  }

  async function saveDepartment() {
    const name = departmentDraft.name.trim()
    if (!name) {
      toast.error('Department name is required')
      return
    }
    const values = {
      name,
      retailer: departmentDraft.retailer || null,
      primary_contact: departmentDraft.primary_contact || null,
      category: departmentDraft.category.trim() || null,
      division: departmentDraft.division.trim() || null,
      active: selectedDepartment?.active ?? true,
    }
    try {
      if (departmentDraft.id) {
        const display = {
          retailer: customerById.get(departmentDraft.retailer) ?? values.retailer,
          primary_contact: contacts.find((contact) => contact.id === departmentDraft.primary_contact) ?? values.primary_contact,
        }
        await updateDepartment.mutateAsync({ id: departmentDraft.id, values, display })
        toast.success('Department updated')
      } else {
        await createDepartment.mutateAsync(values)
        setDepartmentDraft(departmentForm())
        toast.success('Department created')
      }
    } catch (error) {
      toast.error('Could not save department', { description: logError('DepartmentsTab.saveDepartment', error) })
    }
  }

  async function removeDepartment() {
    if (!departmentDraft.id || !selectedDepartment) return
    try {
      await deleteDepartmentMutation.mutateAsync(departmentDraft.id)
      setDepartmentDraft(departmentForm())
      toast.success('Department deleted')
    } catch (error) {
      // The server-side guard (issue #35) refuses with exact reference counts.
      if (error instanceof DepartmentInUseError) {
        toast.error('Department not deleted — it is still in use', { description: departmentUseSummary(error.counts) })
      } else {
        toast.error('Could not delete department', { description: logError('DepartmentsTab.removeDepartment', error) })
      }
    } finally {
      setConfirmingDepartmentDelete(false)
    }
  }

  if (departmentsQuery.isError || customersQuery.isError || (loadContacts && contactsQuery.isError)) {
    return <ErrorState onRetry={() => {
      if (departmentsQuery.isError) void departmentsQuery.refetch()
      if (customersQuery.isError) void customersQuery.refetch()
      if (loadContacts && contactsQuery.isError) void contactsQuery.refetch()
    }} />
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
      <section className="min-w-0 rounded-[8px] border bg-card shadow-[var(--shadow-xs)]">
        <div className="border-b p-4">
          <SectionHeader title="Department Directory" description={`${departments.length.toLocaleString()} customer-linked departments`} />
        </div>
        <DataTable
          rows={departments}
          columns={departmentColumns}
          getRowId={(d) => d.id}
          onRowClick={editDepartment}
          loading={loading}
          pageSize={25}
          emptyIcon={<Database className="size-5" />}
          emptyTitle="No departments yet"
          emptyDescription="Add departments here and they will appear in customer-dependent dropdowns."
          initialSort={{ key: 'retailer', dir: 'asc' }}
        />
      </section>

      <section className="rounded-[8px] border bg-card p-4 shadow-[var(--shadow-xs)]">
        <SectionHeader
          title={departmentDraft.id ? 'Edit Department' : 'Add Department'}
          description="Departments feed customer-dependent dropdowns."
        />
        <div className="mt-4 grid gap-3">
          <div className="grid gap-1.5">
            <Label>Name</Label>
            <Input
              value={departmentDraft.name}
              onChange={(e) => setDepartmentDraft((d) => ({ ...d, name: e.target.value }))}
              placeholder="Buying, Seasonal, Ecommerce..."
            />
          </div>
          <div className="grid gap-1.5">
            <Label>Customer</Label>
            <Combobox
              options={customerOptions}
              value={departmentDraft.retailer}
              onChange={(v) =>
                setDepartmentDraft((d) => {
                  // Changing the customer drops a primary contact that
                  // no longer belongs to it (DepartmentsPage pattern).
                  const currentContact = contacts.find((b) => b.id === d.primary_contact)
                  const contactBelongs = !v || idOf(currentContact?.retailer) === v
                  return contactBelongs ? { ...d, retailer: v } : { ...d, retailer: v, primary_contact: '' }
                })
              }
              placeholder="Select customer"
            />
          </div>
          <div
            className="grid gap-1.5"
            onFocusCapture={() => setContactPickerUsed(true)}
            onClickCapture={() => setContactPickerUsed(true)}
          >
            <Label>Primary Contact</Label>
            <Combobox
              options={contactOptions}
              value={departmentDraft.primary_contact}
              onChange={(v) => setDepartmentDraft((d) => ({ ...d, primary_contact: v }))}
              placeholder="Select contact"
              emptyText={loadContacts && contactsQuery.isPending ? "Loading…" : undefined}
            />
          </div>
          <div className="grid gap-1.5">
            <Label>Category</Label>
            <Input
              value={departmentDraft.category}
              onChange={(e) => setDepartmentDraft((d) => ({ ...d, category: e.target.value }))}
              placeholder="Optional category"
            />
          </div>
          <div className="grid gap-1.5">
            <Label>Division</Label>
            <Input
              value={departmentDraft.division}
              onChange={(e) => setDepartmentDraft((d) => ({ ...d, division: e.target.value }))}
              placeholder="Optional division"
            />
          </div>
          <div className="flex flex-wrap gap-2 pt-1">
            <Button onClick={saveDepartment} disabled={busy}>
              {departmentDraft.id ? <Save className="size-4" /> : <Plus className="size-4" />}
              {departmentDraft.id ? 'Save' : 'Add'}
            </Button>
            {departmentDraft.id ? (
              <>
                <Button variant="outline" onClick={() => { setDepartmentDraft(departmentForm()) }} disabled={busy}>
                  New
                </Button>
                <Button variant="outline" onClick={() => setConfirmingDepartmentDelete(true)} disabled={busy}>
                  <Trash2 className="size-4" />
                  Delete
                </Button>
              </>
            ) : null}
          </div>
        </div>
      </section>
      <ConfirmDeleteDialog
        open={confirmingDepartmentDelete && !!departmentDraft.id}
        title="Delete this department?"
        message={`"${selectedDepartment?.name || departmentDraft.name || 'This department'}" will be deleted for good. Records still referencing it block the delete.`}
        detail="A department referenced by contacts, programs, emails, meetings, notes or tasks cannot be deleted."
        confirmLabel="Delete department"
        destructive
        pending={busy}
        onConfirm={() => void removeDepartment()}
        onClose={() => setConfirmingDepartmentDelete(false)}
      />
    </div>
  )
}
