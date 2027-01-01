import { useMemo, useState } from 'react'
import { Contact, Pencil, Route, X } from 'lucide-react'
import { toast } from 'sonner'
import { DetailDrawer, DescriptionItem, DescriptionList, DrawerSection } from '@/components/app/DetailDrawer'
import { Combobox, type ComboOption } from '@/components/app/Combobox'
import { NameAvatar } from '@/components/app/NameAvatar'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { StageBadge } from '@/features/crm/components/CrmStatusBadge'
import { StatCard } from '@/features/crm/components/StatCard'
import { useCanEditDepartmentsAndPrograms } from '@/features/crm/customerEditRights'
import {
  listData,
  useContactsForCustomerQuery,
  useContactsForDepartmentQuery,
  useOpportunitiesQuery,
  useUpdateDepartmentMutation,
} from '@/features/crm/queries'
import { formatDate, formatAmount, idOf, label, relatedName } from '@/features/crm/format'
import { logError } from '@/lib/errors'
import type { CrmDepartment } from '@/lib/types'

export function DepartmentDrawer({ row, departments, onClose }: { row: CrmDepartment | null; departments: CrmDepartment[]; onClose: () => void }) {
  // Scoped feeds (#57): this department's contacts, plus the owning customer's
  // contacts for the primary-contact picker — no whole-table contact download.
  const contactsQuery = useContactsForDepartmentQuery(row?.id)
  const contacts = listData(contactsQuery.data)
  const customerId = row ? idOf(row.retailer) : null
  const customerContactsQuery = useContactsForCustomerQuery(customerId)
  const customerContacts = listData(customerContactsQuery.data)
  const opportunitiesQuery = useOpportunitiesQuery(-1)
  const opportunities = listData(opportunitiesQuery.data)
  const updateDepartment = useUpdateDepartmentMutation()
  const canEdit = useCanEditDepartmentsAndPrograms()
  const [renameOpen, setRenameOpen] = useState(false)
  const [nameDraft, setNameDraft] = useState('')

  const related = useMemo(() => {
    if (!row) return { programs: [] }
    return {
      // The scoped feed is already only this department's contacts (#57).
      programs: opportunities.filter((o) => idOf(o.department) === row.id),
    }
  }, [row, opportunities])

  const contactOptions = useMemo<ComboOption[]>(() => {
    if (!row) return []
    return customerContacts
      .map((b) => ({ value: b.id, label: b.name, hint: b.job_title ?? undefined }))
      .sort((a, b) => a.label.localeCompare(b.label))
  }, [row, customerContacts])
  const categoryOptions = useMemo<ComboOption[]>(() => distinctOptions(departments.map((d) => d.category)), [departments])
  const divisionOptions = useMemo<ComboOption[]>(() => distinctOptions(departments.map((d) => d.division)), [departments])

  async function save(values: Partial<CrmDepartment>, successMessage?: string): Promise<boolean> {
    if (!row) return false
    try {
      await updateDepartment.mutateAsync({ id: row.id, values })
      if (successMessage) toast.success(successMessage)
      return true
    } catch (error) {
      toast.error('Could not update department', { description: logError('DepartmentDrawer.save', error) })
      return false
    }
  }

  async function confirmRename() {
    const name = nameDraft.trim()
    if (!row || !name || name === row.name) return
    if (await save({ name }, `Department renamed to ${name}`)) setRenameOpen(false)
  }

  return (
    <>
      <DetailDrawer
      open={!!row}
      onClose={onClose}
      title={row?.name || 'Department'}
      subtitle={row ? relatedName(row.retailer) : undefined}
      footer={
        <>
          {canEdit ? (
            <Button variant="outline" size="sm" onClick={() => { setNameDraft(row?.name ?? ''); setRenameOpen(true) }}>
              <Pencil className="size-[13px]" /> Rename department
            </Button>
          ) : null}
          <Button variant="outline" size="sm" onClick={onClose}>
            <X className="size-[13px]" /> Close
          </Button>
        </>
      }
      >
      {row ? (
        <>
          <DrawerSection>
            <div className="grid grid-cols-2 gap-[10px]">
              <StatCard
                icon={<Contact className="size-[14px]" />}
                iconColor="oklch(0.62 0.15 165)"
                label="Contacts"
                value={contactsQuery.isError ? '—' : contacts.length}
              />
              <StatCard
                icon={<Route className="size-[14px]" />}
                iconColor="oklch(0.62 0.17 300)"
                label="Programs"
                value={opportunitiesQuery.isError ? '—' : related.programs.length}
              />
            </div>
          </DrawerSection>

          <DrawerSection>
            <DescriptionList>
              <DescriptionItem term="Customer">{relatedName(row.retailer)}</DescriptionItem>
              <DescriptionItem term="Primary contact">
                <div className="space-y-[4px]">
                  <Combobox options={contactOptions} value={idOf(row.primary_contact)} onChange={(value) => void save({ primary_contact: value || null })} placeholder="Select contact" className="h-8" disabled={!canEdit} />
                  {customerContactsQuery.isError ? (
                    // An empty picker on failure would read as "this customer
                    // has no contacts" (#58 rule) — say what failed instead.
                    <p className="text-[11px] text-destructive">
                      Could not load this customer’s contacts.{' '}
                      <button
                        type="button"
                        className="underline underline-offset-2"
                        onClick={() => void customerContactsQuery.refetch()}
                      >
                        Retry
                      </button>
                    </p>
                  ) : null}
                </div>
              </DescriptionItem>
              <DescriptionItem term="Category">
                <Combobox options={categoryOptions} value={row.category ?? ''} onChange={(value) => void save({ category: value || null })} placeholder="Select category" className="h-8" disabled={!canEdit} />
              </DescriptionItem>
              <DescriptionItem term="Division">
                <Combobox options={divisionOptions} value={row.division ?? ''} onChange={(value) => void save({ division: value || null })} placeholder="Select division" className="h-8" disabled={!canEdit} />
              </DescriptionItem>
            </DescriptionList>
          </DrawerSection>

          <DrawerSection title={`Contacts (${contactsQuery.isError ? '—' : contacts.length})`}>
            {contactsQuery.isError ? (
              // A failed scoped load must not read as "no contacts assigned" (#58 rule).
              <p className="text-[12px] text-destructive">
                Could not load this department’s contacts.{' '}
                <button type="button" className="underline underline-offset-2" onClick={() => void contactsQuery.refetch()}>
                  Retry
                </button>
              </p>
            ) : contacts.length ? (
              <ul className="divide-y rounded-[8px] border">
                {contacts.map((c) => (
                  <li key={c.id} className="flex items-center gap-[9px] px-[11px] py-[8px]">
                    <NameAvatar name={c.last_name || c.name} size={22} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px] font-[500] text-foreground">{c.name}</div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        {c.email || c.job_title || '—'}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[12px] text-muted-foreground">No contacts assigned to this department.</p>
            )}
          </DrawerSection>

          <DrawerSection title={`Programs (${opportunitiesQuery.isError ? '—' : related.programs.length})`}>
            {opportunitiesQuery.isError ? (
              <p className="text-[12px] text-destructive">
                Could not load this department’s programs.{' '}
                <button type="button" className="underline underline-offset-2" onClick={() => void opportunitiesQuery.refetch()}>
                  Retry
                </button>
              </p>
            ) : related.programs.length ? (
              <ul className="divide-y rounded-[8px] border">
                {related.programs.map((o) => (
                  <li key={o.id} className="flex items-center gap-[8px] px-[11px] py-[8px]">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12.5px] font-[500] text-foreground">
                        {o.name || 'Untitled program'}
                      </div>
                      <div className="truncate text-[11px] text-muted-foreground">
                        {[label(o.program_type), formatDate(o.close_date)].filter((v) => v !== 'Unspecified' && v !== '—').join(' · ') || '—'}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-[6px]">
                      {o.amount ? (
                        <span className="text-[11.5px] font-[650] tabular-nums text-foreground">
                          {formatAmount(o.amount)}
                        </span>
                      ) : null}
                      <StageBadge stage={o.stage} />
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[12px] text-muted-foreground">No programs assigned to this department.</p>
            )}
          </DrawerSection>
        </>
      ) : null}
      </DetailDrawer>
      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename department</DialogTitle>
            <DialogDescription>
              This changes the department name everywhere it appears in CRM. Are you sure you want to rename “{row?.name}”?
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="department-name">New department name</Label>
            <Input id="department-name" value={nameDraft} onChange={(e) => setNameDraft(e.target.value)} autoFocus />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameOpen(false)}>Cancel</Button>
            <Button onClick={() => void confirmRename()} disabled={!nameDraft.trim() || nameDraft.trim() === row?.name || updateDepartment.isPending}>Yes, rename department</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

function distinctOptions(values: (string | null)[]): ComboOption[] {
  return Array.from(new Set(values.map((value) => value?.trim()).filter(Boolean) as string[]))
    .sort((a, b) => label(a).localeCompare(label(b)))
    .map((value) => ({ value, label: label(value) }))
}
