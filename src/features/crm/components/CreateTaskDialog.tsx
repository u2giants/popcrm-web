import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Combobox, type ComboOption } from '@/components/app/Combobox'
import { CreateDialogButtons, CreateDialogShell, FormField } from '@/features/crm/components/CreateDialogShell'
import { listData, useAllContactsQuery, useContactsForCustomerQuery, useCreateTaskMutation, useCustomerPickerQuery } from '@/features/crm/queries'
import { idOf } from '@/features/crm/format'
import { customerPickerOptions } from '@/features/crm/customerOptions'
import { logError } from '@/lib/errors'

// Adds a task from the Tasks page. The backend write is the same crm.task
// insert Data Admin uses; the customer and contact pickers narrow each other.
export function CreateTaskDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <CreateDialogShell open={open} onClose={onClose} title="New task" description="Add work to track on the Tasks page.">
      <TaskForm onClose={onClose} />
    </CreateDialogShell>
  )
}

function TaskForm({ onClose }: { onClose: () => void }) {
  const customers = listData(useCustomerPickerQuery(-1).data)
  const createTask = useCreateTaskMutation()
  const [title, setTitle] = useState('')
  const [dueAt, setDueAt] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [contactId, setContactId] = useState('')
  const [body, setBody] = useState('')
  // The form only exists while the dialog is open, so the contact picker is
  // naturally gated to open dialogs. Once a customer is chosen only that
  // customer's contacts are asked for (#120); a full list that is already
  // loaded fills the picker until they arrive.
  const allContactsQuery = useAllContactsQuery(-1, !customerId)
  const customerContactsQuery = useContactsForCustomerQuery(customerId)
  const contactsQuery = customerId ? customerContactsQuery : allContactsQuery
  const contacts = listData(contactsQuery.data ?? allContactsQuery.data)
  const contactsLoading = contactsQuery.isLoading && !contacts.length

  const customerOptions = useMemo(() => customerPickerOptions(customers), [customers])
  const contactOptions = useMemo<ComboOption[]>(
    () =>
      contacts
        .filter((c) => !customerId || idOf(c.customer) === customerId)
        // Every match is offered; Combobox caps what it draws and searches the rest.
        .map((c) => ({ value: c.id, label: c.name || '—', hint: c.email ?? undefined })),
    [contacts, customerId],
  )

  const canSave = !!title.trim() && !createTask.isPending

  async function save() {
    if (!canSave) return
    try {
      await createTask.mutateAsync({
        title: title.trim(),
        body: body.trim() || null,
        status: 'TODO',
        due_at: dueAt ? new Date(`${dueAt}T12:00:00`).toISOString() : null,
        customer: customerId || null,
        contact: contactId || null,
      })
      toast.success('Task added')
      onClose()
    } catch (error) {
      toast.error('Could not add task', { description: logError('CreateTaskDialog.save', error) })
    }
  }

  return (
    <>
      <div className="grid gap-3">
        <FormField label="Title" htmlFor="nt-title">
          <Input
            id="nt-title"
            value={title}
            autoFocus
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && canSave) void save() }}
          />
        </FormField>
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Due date" htmlFor="nt-due">
            <Input id="nt-due" type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
          </FormField>
          <FormField label="Customer">
            <Combobox
              options={customerOptions}
              value={customerId}
              onChange={(v) => {
                setCustomerId(v)
                const contact = contacts.find((c) => c.id === contactId)
                if (contact && idOf(contact.customer) !== v) setContactId('')
              }}
              placeholder="Select customer"
            />
          </FormField>
        </div>
        <FormField label="Contact">
          <Combobox
            options={contactOptions}
            value={contactId}
            onChange={setContactId}
            placeholder={contactsLoading ? 'Loading contacts…' : 'Select contact'}
            emptyText={contactsLoading ? 'Loading contacts…' : 'No matches'}
          />
        </FormField>
        <FormField label="Details" htmlFor="nt-body">
          <Textarea id="nt-body" value={body} onChange={(e) => setBody(e.target.value)} className="min-h-20" />
        </FormField>
      </div>

      <CreateDialogButtons
        label="Add task"
        pending={createTask.isPending}
        canSave={canSave}
        onSave={save}
        onClose={onClose}
      />
    </>
  )
}
