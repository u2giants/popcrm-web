import { useCallback, useMemo } from 'react'
import { Combobox } from '@/components/app/Combobox'
import { DescriptionItem } from '@/components/app/DetailDrawer'
import type { CrmContact } from '@/features/crm/contact'
import { departmentOptions } from '@/features/crm/customerDepartment'
import { idOf, label, relatedName } from '@/features/crm/format'
import { cn } from '@/lib/utils'
import type { CrmDepartment } from '@/lib/types'

/** Scope, customer and department: how this contact belongs to a company. */
export function ContactRelationshipFields({
  contact,
  departments,
  showCustomer,
  focusDepartment,
  disabled,
  onScope,
  onDepartment,
}: {
  contact: CrmContact
  departments: CrmDepartment[]
  showCustomer: boolean
  focusDepartment: boolean
  disabled: boolean
  onScope: (scope: string) => void
  onDepartment: (departmentId: string) => void
}) {
  // Scroll the Department row into view once per contact (#59). The scroll
  // callback's identity is keyed on the record id, so React invokes it only
  // when the row mounts for this contact — never on the re-renders that
  // typing causes (the old inline ref scrolled on every one of those and
  // yanked the form around). An effect cannot do this: it fires before the
  // Sheet's portal content mounts, while the row is still absent.
  const contactId = contact.id
  const scrollDepartmentIntoView = useCallback((el: HTMLDivElement | null) => {
    el?.scrollIntoView({ block: 'center' })
    // contactId is intentionally unused here: it keys the callback's identity so
    // React re-invokes the ref (and re-scrolls) exactly once per contact.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contactId])
  const customerId = idOf(contact.retailer)
  const departmentChoices = useMemo(() => departmentOptions(customerId, departments), [customerId, departments])

  // While editing, only these two rows are left, and the list's narrow first
  // column cannot hold either control, so each takes the full width.
  const fullRow = !showCustomer

  return (
    <>
      <DescriptionItem term="Scope" full={fullRow}>
        <select
          className="h-8 rounded-[7px] border bg-background px-2 text-[12.5px] outline-none focus:border-ring"
          value={contact.scope ?? ''}
          onChange={(e) => onScope(e.target.value)}
          disabled={disabled}
        >
          <option value="">Unspecified — not set</option>
          <option value="COMPANY_WIDE">{label('COMPANY_WIDE')}</option>
          <option value="DEPARTMENT">{label('DEPARTMENT')}</option>
          <option value="IGNORED">{label('IGNORED')}</option>
        </select>
      </DescriptionItem>
      {showCustomer ? <DescriptionItem term="Customer">{relatedName(contact.retailer)}</DescriptionItem> : null}
      <div
        ref={focusDepartment ? scrollDepartmentIntoView : undefined}
        className={cn(
          'min-w-0 rounded-[6px] -mx-1.5 -my-1 px-1.5 py-1',
          fullRow && 'col-span-2',
          focusDepartment && 'animate-in fade-in-0 slide-in-from-left-4 duration-700 ring-1 ring-primary/35 bg-primary/5',
        )}
      >
        <dt className="text-[12px] text-muted-foreground">Department</dt>
        <dd className="mt-0.5">
          <Combobox
            options={departmentChoices}
            value={idOf(contact.department)}
            onChange={onDepartment}
            placeholder="Select department"
            disabled={disabled}
            className="h-8 max-w-[240px] text-[12.5px]"
          />
        </dd>
      </div>
    </>
  )
}
