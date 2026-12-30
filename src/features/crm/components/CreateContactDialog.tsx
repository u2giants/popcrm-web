import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { Combobox } from '@/components/app/Combobox'
import { CreateDialogButtons, CreateDialogShell, FormField } from '@/features/crm/components/CreateDialogShell'
import { listData, useCreateContactMutation, useCustomerPickerQuery, useDepartmentsQuery } from '@/features/crm/queries'
import { changeCustomer, departmentOptions } from '@/features/crm/customerDepartment'
import { customerPickerOptions } from '@/features/crm/customerOptions'
import { isEmailAddress } from '@/lib/emailAddress'
import { logError } from '@/lib/errors'

// Adds a contact through api.crm_create_contact, which also enforces the
// name/email rules server-side; the checks here keep the button honest.
export function CreateContactDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <CreateDialogShell open={open} onClose={onClose} title="New contact" description="Add a buyer or contact to the CRM.">
      <ContactForm onClose={onClose} />
    </CreateDialogShell>
  )
}

function ContactForm({ onClose }: { onClose: () => void }) {
  const retailers = listData(useCustomerPickerQuery(-1).data)
  const departments = listData(useDepartmentsQuery(-1).data)
  const createContact = useCreateContactMutation()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [jobTitle, setJobTitle] = useState('')
  const [retailerId, setRetailerId] = useState('')
  const [departmentId, setDepartmentId] = useState('')

  const customerOptions = useMemo(() => customerPickerOptions(retailers), [retailers])
  const departmentChoices = useMemo(() => departmentOptions(retailerId, departments), [departments, retailerId])

  const trimmedEmail = email.trim()
  const emailLooksWrong = !!trimmedEmail && !isEmailAddress(trimmedEmail)
  const canSave = !!name.trim() && !emailLooksWrong && !createContact.isPending

  async function save() {
    if (!canSave) return
    try {
      const created = await createContact.mutateAsync({
        name: name.trim(),
        email: trimmedEmail || null,
        phone: phone.trim() || null,
        job_title: jobTitle.trim() || null,
        retailer_id: retailerId || null,
        department_id: departmentId || null,
      })
      toast.success(`${created.name || name.trim()} added`)
      onClose()
    } catch (error) {
      toast.error('Could not add contact', { description: logError('CreateContactDialog.save', error) })
    }
  }

  return (
    <>
      <div className="grid gap-3">
        <FormField label="Name" htmlFor="nc-name">
          <Input
            id="nc-name"
            value={name}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && canSave) void save() }}
          />
        </FormField>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField
            label="Email"
            htmlFor="nc-email"
            error={emailLooksWrong && 'That email address does not look right.'}
          >
            <Input
              id="nc-email"
              type="email"
              value={email}
              aria-invalid={emailLooksWrong}
              onChange={(e) => setEmail(e.target.value)}
            />
          </FormField>
          <FormField label="Phone" htmlFor="nc-phone">
            <Input id="nc-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </FormField>
        </div>
        <FormField label="Title" htmlFor="nc-title">
          <Input id="nc-title" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
        </FormField>
        <FormField label="Customer">
          <Combobox
            options={customerOptions}
            value={retailerId}
            onChange={(v) => {
              setRetailerId(v)
              if (changeCustomer({ department: departmentId }, v, departments).department === null) setDepartmentId('')
            }}
            placeholder="Select customer"
          />
        </FormField>
        <FormField label="Department" hint={!retailerId && 'Pick a customer first.'}>
          <Combobox
            options={departmentChoices}
            value={departmentId}
            onChange={setDepartmentId}
            placeholder="Select department"
            disabled={!retailerId}
          />
        </FormField>
      </div>

      <CreateDialogButtons
        label="Add contact"
        pending={createContact.isPending}
        canSave={canSave}
        onSave={save}
        onClose={onClose}
      />
    </>
  )
}
