import type { CrmContact } from '@/features/crm/contact'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Ban, Copy, Save, UserRound, X } from 'lucide-react'
import { DetailDrawer, DescriptionItem, DescriptionList, DrawerSection } from '@/components/app/DetailDrawer'
import { Combobox, type ComboOption } from '@/components/app/Combobox'
import { ContactDrawer } from '@/features/crm/components/ContactDrawer'
import { useIsEffectiveAdmin } from '@/auth/adminAccess'
import { ConfirmDeleteDialog } from '@/features/crm/components/ConfirmDeleteDialog'
import { CrmStatusBadge } from '@/features/crm/components/CrmStatusBadge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  listData,
  useCreateIgnoreRuleMutation,
  useDepartmentsQuery,
  useCustomerPickerQuery,
  useContactsByEmailQuery,
  useOpportunitiesQuery,
  useUpdateEmailMutation,
} from '@/features/crm/queries'
import { manualRouteChange, methodLabel, routeFields, routeOf, statusForRoute } from '@/features/crm/emailRouting'
import { subjectPatternProblem } from '@/features/crm/ignoreRules'
import { countEmailsMatchingSubject } from '@/features/crm/api'
import { customerPickerOptions, buildRetailerById } from '@/features/crm/pages/_shared'
import { formatDateTime, idOf, label, relatedName } from '@/features/crm/format'
import { logError } from '@/lib/errors'
import type { CrmEmailMessage, Retailer } from '@/lib/types'

export function EmailDrawer({
  row,
  onClose,
}: {
  row: CrmEmailMessage | null
  onClose: () => void
}) {
  // The sender's contact card stacks on top of this drawer when opened from
  // the From address, landing directly on the Department setting.
  const [contact, setContact] = useState<CrmContact | null>(null)
  return (
    <>
      <DetailDrawer
        open={!!row}
        onClose={onClose}
        title={row?.subject || 'Email message'}
        subtitle={row?.sender ?? undefined}
        status={row ? <CrmStatusBadge kind="routing" status={row.routing_status} /> : undefined}
      >
        {row ? <EmailDrawerForm key={row.id} row={row} onClose={onClose} onOpenContact={setContact} /> : null}
      </DetailDrawer>
      <ContactDrawer row={contact} focusDepartment onClose={() => setContact(null)} />
    </>
  )
}

// First email address in a sender header ("Jane Doe <jane@retailer.com>").
function senderAddress(sender: string | null | undefined): string {
  const match = String(sender || '').match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/)
  return (match?.[0] ?? '').toLowerCase()
}

/**
 * Lookup for one relation level, seeded from the picker feed and folded
 * together with the email row's own current link. The programs feed excludes
 * archived rows (shared-db 20261106144600), so without the fold an archived
 * program resolves to null and the next save silently clears it (issue #50).
 */
function relationById<T extends { id: string }>(feed: T[], current: string | T | null): Map<string, T> {
  const map = new Map(feed.map((row) => [row.id, row]))
  const rel = current && typeof current === 'object' ? current : null
  if (rel && !map.has(rel.id)) map.set(rel.id, rel)
  return map
}

// Append the row's own current value to a picker list when the feed filter
// hid it, so the selected option always renders — marked 'archived' when the
// value left the feed or is flagged inactive.
function withCurrentOption<T extends { id: string }>(
  options: ComboOption[],
  currentId: string,
  byId: Map<string, T>,
  labelOf: (row: T) => string,
  isArchived: (row: T | undefined) => boolean,
): ComboOption[] {
  if (!currentId || options.some((o) => o.value === currentId)) return options
  const current = byId.get(currentId)
  const name = current ? labelOf(current) : currentId
  return [...options, { value: currentId, label: isArchived(current) ? `${name} (archived)` : name }]
}

function EmailDrawerForm({ row, onClose, onOpenContact }: { row: CrmEmailMessage; onClose: () => void; onOpenContact: (contact: CrmContact) => void }) {
  const retailersQuery = useCustomerPickerQuery(-1)
  const opportunitiesQuery = useOpportunitiesQuery(-1)
  const departmentsQuery = useDepartmentsQuery(-1)
  const updateEmailMutation = useUpdateEmailMutation()
  const createIgnoreRuleMutation = useCreateIgnoreRuleMutation()
  const isEffectiveAdmin = useIsEffectiveAdmin()
  const retailers = listData(retailersQuery.data)
  // Only the sender's own contact is needed, never the whole list (#120).
  const senderQuery = useContactsByEmailQuery(senderAddress(row.sender))
  const senderContacts = listData(senderQuery.data)
  const onlySenderContact = senderContacts.length === 1 ? senderContacts[0] : undefined
  const opportunities = listData(opportunitiesQuery.data)
  const departments = listData(departmentsQuery.data)
  // What the person saw on opening. Edits are measured against this, so a
  // background change to the row while the panel is open is never mistaken for
  // the person's own edit.
  const [opened] = useState(() => ({ ...routeOf(row), method: row.routing_method }))
  const [status, setStatus] = useState(opened.status)
  const [retailer, setRetailer] = useState(opened.company ?? '')
  const [department, setDepartment] = useState(opened.department ?? '')
  const [opportunity, setOpportunity] = useState(opened.program ?? '')
  const [saving, setSaving] = useState(false)
  const [ignoring, setIgnoring] = useState(false)
  // Issue #53: a subject rule is never created on one click — the pattern and
  // its stored-email match count are confirmed first.
  const [pendingIgnorePattern, setPendingIgnorePattern] = useState<string | null>(null)
  const [confirmingIgnore, setConfirmingIgnore] = useState(false)
  const [ignoreMatchCount, setIgnoreMatchCount] = useState<number | null>(null)
  const [countingMatches, setCountingMatches] = useState(false)

  const retailerOptions = useMemo<ComboOption[]>(
    () =>
      customerPickerOptions(
        retailers,
        retailer,
        (r) => r.domain ?? undefined,
        typeof row.retailer === 'object' && row.retailer ? (row.retailer as Retailer) : null,
      ),
    [retailers, retailer, row.retailer],
  )
  const retailerById = useMemo(
    () => buildRetailerById(retailers, [typeof row.retailer === 'object' ? row.retailer : null]),
    [retailers, row.retailer],
  )
  // The row's own department and program stay resolvable even when the feeds
  // no longer list them, so an unchanged link survives the next save.
  const departmentById = useMemo(() => relationById(departments, row.department), [departments, row.department])
  const opportunityById = useMemo(() => relationById(opportunities, row.opportunity), [opportunities, row.opportunity])
  const departmentOptions = useMemo<ComboOption[]>(
    () =>
      withCurrentOption(
        departments
          .filter((d) => !retailer || idOf(d.retailer) === retailer)
          .map((d) => ({ value: d.id, label: d.name, hint: relatedName(d.retailer) })),
        department,
        departmentById,
        (d) => d.name,
        (d) => !d || d.active === false,
      ),
    [departments, retailer, department, departmentById],
  )
  const opportunityOptions = useMemo<ComboOption[]>(
    () =>
      withCurrentOption(
        // The chosen department's programs, plus the customer's programs that
        // have no department, which no department would ever offer.
        opportunities
          .filter((o) => {
            const programDepartment = idOf(o.department)
            return programDepartment
              ? programDepartment === department
              : Boolean(retailer) && idOf(o.retailer) === retailer
          })
          .map((o) => ({
            value: o.id,
            label: o.name || 'Untitled program',
            hint: relatedName(o.retailer),
          })),
        opportunity,
        opportunityById,
        (o) => o.name || 'Untitled program',
        // The programs feed already excludes archived rows, so a current
        // program missing from it is archived. One that is in the feed but not
        // under this department is simply kept visible.
        (o) => !opportunities.some((listed) => listed.id === o?.id),
      ),
    [opportunities, retailer, department, opportunity, opportunityById],
  )

  const change = manualRouteChange(opened, { company: retailer, department, program: opportunity, status })
  // Once a level changes, the status follows the levels and the method is
  // Manual, so the panel always shows exactly what Apply will save.
  const levelsChanged = change !== null && 'company' in change
  const shownStatus = levelsChanged ? change.routing_status : status
  const shownMethod = levelsChanged ? change.routing_method : opened.method
  const statusOptions = levelsChanged
    ? [shownStatus]
    : [...new Set([opened.status, statusForRoute(opened.company, opened.department, opened.program), 'SKIPPED'])]

  function pickCustomer(next: string) {
    if (next === retailer) return
    setRetailer(next)
    setDepartment('')
    setOpportunity('')
  }

  function pickDepartment(next: string) {
    if (next === department) return
    setDepartment(next)
    setOpportunity('')
    // The database files a department under its own customer; show that here too.
    if (next && !retailer) setRetailer(idOf(departmentById.get(next)?.retailer))
  }

  function copySenderAddress() {
    const address = senderAddress(row.sender)
    if (!address) return
    void navigator.clipboard
      .writeText(address)
      .then(() => toast.success('Address copied'))
      .catch(() => toast.error('Could not copy address'))
  }

  async function save() {
    setSaving(true)
    try {
      // Nothing changed, nothing sent. An unchanged link, say a program archived
      // since it was set, keeps its id through the save (issue #50).
      if (change) {
        const values = routeFields(change, { retailerById, departmentById, opportunityById })
        await updateEmailMutation.mutateAsync({ id: row.id, values })
        toast.success('Routing saved')
      }
      onClose()
    } catch (error) {
      toast.error('Could not save routing', { description: logError('EmailDrawer.saveRouting', error) })
    } finally {
      setSaving(false)
    }
  }

  function closeIgnoreConfirm() {
    setConfirmingIgnore(false)
    setPendingIgnorePattern(null)
    setIgnoreMatchCount(null)
  }

  function requestIgnoreSubject() {
    const pattern = (row.subject || '').trim()
    if (!pattern) {
      toast.error('No subject to build a rule from')
      return
    }
    const problem = subjectPatternProblem(pattern)
    if (problem) {
      toast.error(problem)
      return
    }
    setPendingIgnorePattern(pattern)
    setIgnoreMatchCount(null)
    setCountingMatches(true)
    setConfirmingIgnore(true)
    void countEmailsMatchingSubject(pattern)
      .then(setIgnoreMatchCount)
      .catch((error) => logError('EmailDrawer.ignoreSubjectPreview', error))
      .finally(() => setCountingMatches(false))
  }

  async function confirmIgnoreSubject() {
    if (!pendingIgnorePattern) return
    setIgnoring(true)
    try {
      await createIgnoreRuleMutation.mutateAsync({ name: pendingIgnorePattern, pattern: pendingIgnorePattern, rule_type: 'SUBJECT', match_type: 'CONTAINS', emails_skipped: 0 })
      toast.success('Ignore rule created from subject')
      closeIgnoreConfirm()
    } catch (error) {
      toast.error('Could not create ignore rule', { description: logError('EmailDrawer.ignoreSubject', error) })
    } finally {
      setIgnoring(false)
    }
  }

  return (
    <>
      {/* Message header */}
      <DrawerSection>
        <DescriptionList>
          <DescriptionItem term="From">
            <ContextMenu>
              <ContextMenuTrigger asChild>
                <button
                  type="button"
                  title="Right-click to open this sender's contact card"
                  className="cursor-pointer rounded-[4px] text-left underline decoration-transparent underline-offset-2 transition-[text-decoration-color] hover:decoration-current focus-visible:decoration-current"
                  // One match is the normal case, so a plain click opens it too.
                  onClick={() => { if (onlySenderContact) onOpenContact(onlySenderContact) }}
                >
                  {row.sender || '—'}
                </button>
              </ContextMenuTrigger>
              <ContextMenuContent>
                {senderContacts.length ? (
                  senderContacts.map((c) => (
                    <ContextMenuItem key={c.id} onSelect={() => onOpenContact(c)}>
                      <UserRound />
                      Open contact card{c.name ? ` — ${c.name}` : ''}
                      {idOf(c.retailer) ? (
                        <span className="ml-auto truncate text-xs text-muted-foreground">
                          {relatedName(c.retailer)}
                        </span>
                      ) : null}
                    </ContextMenuItem>
                  ))
                ) : (
                  <ContextMenuLabel className="text-xs font-normal text-muted-foreground">
                    {senderQuery.isError
                      ? 'Could not look up this address'
                      : senderQuery.isLoading
                        ? 'Looking up this address…'
                        : 'No contact saved for this address'}
                  </ContextMenuLabel>
                )}
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={copySenderAddress}>
                  <Copy />
                  Copy address
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          </DescriptionItem>
          <DescriptionItem term="Received">{formatDateTime(row.received_at)}</DescriptionItem>
          <DescriptionItem term="To" full>{row.recipients || '—'}</DescriptionItem>
        </DescriptionList>
      </DrawerSection>

      {/* Email preview — styled as a mail excerpt */}
      <DrawerSection title="Preview">
        <div className="overflow-hidden rounded-[8px] border">
          <div className="border-b bg-muted/40 px-[11px] py-[8px]">
            <p className="text-[11.5px] font-[550] text-foreground">{row.subject || '(no subject)'}</p>
            <p className="text-[11px] text-muted-foreground">{row.sender}</p>
          </div>
          <div className="max-h-44 overflow-y-auto px-[11px] py-[10px] text-[12px] leading-[1.65] text-muted-foreground whitespace-pre-wrap">
            {row.body_preview || 'No preview available.'}
          </div>
        </div>
      </DrawerSection>

      {/* Routing fields */}
      <DrawerSection title="Routing">
        <div className="grid gap-[14px] sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label>Status</Label>
            <Select value={shownStatus} onValueChange={setStatus}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {statusOptions.map((s) => (
                  <SelectItem key={s} value={s}>
                    {label(s)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label>Method</Label>
            <p className="flex h-9 items-center text-sm text-muted-foreground">
              {shownMethod ? methodLabel(shownMethod) : '—'}
            </p>
          </div>
          <div className="grid gap-1.5">
            <Label>Customer</Label>
            <Combobox
              options={retailerOptions}
              value={retailer}
              onChange={pickCustomer}
              placeholder="Select customer"
            />
          </div>
          <div className="grid gap-1.5">
            <Label>Department</Label>
            <Combobox
              options={departmentOptions}
              value={department}
              onChange={pickDepartment}
              placeholder="Select department"
            />
          </div>
          <div className="grid gap-1.5 sm:col-span-2">
            <Label>Opportunity</Label>
            <Combobox
              options={opportunityOptions}
              value={opportunity}
              onChange={setOpportunity}
              placeholder={retailer ? 'Select opportunity' : 'Pick a customer first'}
              emptyText={retailer ? 'No programs for this customer and department' : 'Pick a customer first'}
            />
          </div>
        </div>
      </DrawerSection>

      {/* Action row — ignore rule left (administrators only), cancel + save right */}
      <DrawerSection>
        <div className="flex items-center justify-between gap-2">
          {isEffectiveAdmin ? (
            <Button variant="ghost" size="sm" onClick={requestIgnoreSubject} disabled={ignoring} className="text-muted-foreground">
              <Ban className="size-[13px]" /> Create ignore rule
            </Button>
          ) : null}
          <div className="ml-auto flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={onClose}>
              <X className="size-[13px]" /> Cancel
            </Button>
            <Button size="sm" onClick={save} disabled={saving}>
              <Save className="size-[13px]" /> {saving ? 'Saving…' : 'Apply routing'}
            </Button>
          </div>
        </div>
      </DrawerSection>

      {isEffectiveAdmin ? (
        <ConfirmDeleteDialog
          open={confirmingIgnore}
          title="Create this subject rule?"
          message={`Every future message whose subject contains "${pendingIgnorePattern || ''}" will be skipped as not-customer mail.`}
          detail={
            countingMatches
              ? 'Counting the stored email this would match…'
              : ignoreMatchCount === null
                ? 'The stored-email match count is unavailable right now.'
                : `Matches ${ignoreMatchCount.toLocaleString()} stored email message${ignoreMatchCount === 1 ? '' : 's'} right now.`
          }
          confirmLabel="Create rule"
          pending={ignoring}
          onConfirm={() => void confirmIgnoreSubject()}
          onClose={closeIgnoreConfirm}
        />
      ) : null}
    </>
  )
}
