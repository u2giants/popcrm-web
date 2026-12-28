import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Combobox } from '@/components/app/Combobox'
import { DrawerSection } from '@/components/app/DetailDrawer'
import { Input } from '@/components/ui/input'
import type { CrmContact } from '@/features/crm/contact'
import { changeCustomer, type CustomerDepartmentChange } from '@/features/crm/customerDepartment'
import { idOf } from '@/features/crm/format'
import { customerPickerOptions } from '@/features/crm/customerOptions'
import { isEmailAddress } from '@/lib/emailAddress'
import type { CrmDepartment, Retailer } from '@/lib/types'

export interface ContactDraft {
  id: string
  name: string
  email: string
  phone: string
  job_title: string
  retailer: string
}

/** What a save sends: ids for the customer and department, and only the fields that change. */
export type ContactChange = Omit<Partial<CrmContact>, 'retailer' | 'department'> & CustomerDepartmentChange

const TEXT_FIELDS = [
  ['name', 'Name', 'text'],
  ['email', 'Email', 'email'],
  ['phone', 'Phone', 'tel'],
  ['job_title', 'Title', 'text'],
] as const

/** The unsaved text of one contact. It belongs to that contact only. */
export function useContactDraft(contact: CrmContact | null) {
  const [draft, setDraft] = useState<ContactDraft | null>(null)
  function start() {
    if (!contact) return
    setDraft({
      id: contact.id,
      name: contact.name ?? '',
      email: contact.email ?? '',
      phone: contact.phone ?? '',
      job_title: contact.job_title ?? '',
      retailer: idOf(contact.retailer),
    })
  }
  return { draft: draft?.id === contact?.id ? draft : null, setDraft, start }
}

/** The ids and text to save, or null after telling the user what is wrong. */
export function draftToValues(
  draft: ContactDraft,
  contact: CrmContact,
  departments: readonly CrmDepartment[],
): ContactChange | null {
  const name = draft.name.trim()
  if (!name) {
    toast.error('Name is required')
    return null
  }
  const email = draft.email.trim()
  if (email && !isEmailAddress(email)) {
    toast.error('That email address does not look right')
    return null
  }
  // Only changed fields carry a value: a null email/phone/job_title is the
  // explicit "clear this field" instruction (#39), so an untouched field —
  // including one that was already empty — must not send one.
  const values: ContactChange = { name }
  for (const field of ['email', 'phone', 'job_title'] as const) {
    const text = draft[field].trim()
    if (text !== (contact[field] ?? '')) values[field] = text || null
  }
  if (draft.retailer !== idOf(contact.retailer)) {
    Object.assign(values, changeCustomer(contact, draft.retailer, departments))
  }
  return values
}

export function ContactEditForm({
  draft,
  retailers,
  currentRetailer,
  onChange,
  onSave,
}: {
  draft: ContactDraft
  retailers: Retailer[]
  currentRetailer: string | Retailer | null
  onChange: (draft: ContactDraft) => void
  onSave: () => Promise<void>
}) {
  const customerOptions = useMemo(
    () => customerPickerOptions(
      retailers,
      idOf(currentRetailer),
      undefined,
      typeof currentRetailer === 'object' ? currentRetailer : null,
    ),
    [retailers, currentRetailer],
  )
  return (
    <DrawerSection>
      <div className="grid gap-3">
        {TEXT_FIELDS.map(([key, term, type]) => (
          <label key={key} className="grid gap-1">
            <span className="text-[12px] text-muted-foreground">{term}</span>
            <Input
              type={type}
              value={draft[key]}
              autoFocus={key === 'name'}
              onChange={(e) => onChange({ ...draft, [key]: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Enter') void onSave() }}
              className="h-8 max-w-[320px] text-[12.5px]"
            />
          </label>
        ))}
        <div className="grid gap-1">
          <span className="text-[12px] text-muted-foreground">Customer</span>
          <Combobox
            options={customerOptions}
            value={draft.retailer}
            onChange={(v) => onChange({ ...draft, retailer: v })}
            // Combobox lists its own "Unassigned" row; this is the same word as the value.
            placeholder="Unassigned"
            className="h-8 max-w-[320px] text-[12.5px]"
          />
        </div>
      </div>
    </DrawerSection>
  )
}
