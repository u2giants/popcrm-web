import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Mail, Pencil, Trash2 } from 'lucide-react'
import { DetailDrawer, DescriptionItem, DescriptionList, DrawerSection } from '@/components/app/DetailDrawer'
import { Button } from '@/components/ui/button'
import { ConfirmDeleteDialog } from '@/features/crm/components/ConfirmDeleteDialog'
import { ContactActivity } from '@/features/crm/components/ContactActivity'
import { ContactEditForm, draftToValues, useContactDraft, type ContactChange } from '@/features/crm/components/ContactEditForm'
import { ContactRelationshipFields } from '@/features/crm/components/ContactRelationshipFields'
import { ContactStatusSection } from '@/features/crm/components/ContactStatusSection'
import { MergeContactsDialog } from '@/features/crm/components/MergeContactsDialog'
import { useLatestContact } from '@/features/crm/components/useLatestContact'
import type { CrmContact } from '@/features/crm/contact'
import { changeDepartment, changeForDisplay } from '@/features/crm/customerDepartment'
import { useCanArchiveContacts, useCanEditCustomers } from '@/features/crm/customerEditRights'
import { idOf } from '@/features/crm/format'
import { buildRetailerById } from '@/features/crm/pages/_shared'
import {
  listData,
  useArchiveContactMutation,
  useCustomerPickerQuery,
  useDefunctContactsQuery,
  useDepartmentsQuery,
  useMeetingsQuery,
  useUpdateContactMutation,
} from '@/features/crm/queries'
import { logError } from '@/lib/errors'

export function ContactDrawer({
  row,
  onClose,
  // When opened from an email's From address, jump straight to the Department
  // setting so the sender can be tied to a department in one move.
  focusDepartment = false,
}: {
  row: CrmContact | null
  onClose: () => void
  focusDepartment?: boolean
}) {
  // Loaded before a contact is opened, so the panel never says "none" about a
  // list that is still on its way.
  const meetings = listData(useMeetingsQuery(-1).data)
  const departments = listData(useDepartmentsQuery(-1).data)
  const retailers = listData(useCustomerPickerQuery(-1).data)
  const defunctMap = useDefunctContactsQuery().data ?? {}
  const updateContactMutation = useUpdateContactMutation()
  const canEdit = useCanEditCustomers()
  const canArchive = useCanArchiveContacts()
  const [contact, applySaved] = useLatestContact(row)
  const { draft, setDraft, start } = useContactDraft(contact)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [merging, setMerging] = useState(false)
  const saving = updateContactMutation.isPending

  async function save(values: ContactChange, failure: string, source: string): Promise<boolean> {
    if (!contact) return false
    try {
      await updateContactMutation.mutateAsync({ id: contact.id, values })
      // The save sends ids; the panel shows names, so it keeps the full records.
      applySaved({ ...values, ...changeForDisplay(values, buildRetailerById(retailers), departments) })
      return true
    } catch (error) {
      toast.error(failure, { description: logError(source, error) })
      return false
    }
  }

  async function saveEdit() {
    const values = contact && draft ? draftToValues(draft, contact, departments) : null
    if (values && (await save(values, 'Could not save contact', 'ContactDrawer.saveEdit'))) {
      setDraft(null)
      toast.success('Contact saved')
    }
  }

  const contactMeetings = useMemo(
    () => (row ? meetings.filter((m) => idOf(m.contact) === row.id).slice(0, 6) : []),
    [row, meetings],
  )

  return (
    <DetailDrawer
      open={!!contact}
      onClose={onClose}
      title={contact?.name || 'Contact'}
      subtitle={contact?.job_title || undefined}
      footer={
        draft ? (
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setDraft(null)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={saveEdit} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        ) : contact ? (
          <ContactActions
            email={contact.email}
            onEdit={canEdit ? start : undefined}
            onMerge={canEdit ? () => setMerging(true) : undefined}
            onDelete={canArchive ? () => setConfirmingDelete(true) : undefined}
          />
        ) : undefined
      }
    >
      {contact ? (
        <>
          {draft ? (
            <ContactEditForm
              draft={draft}
              retailers={retailers}
              currentRetailer={contact.retailer}
              onChange={setDraft}
              onSave={saveEdit}
            />
          ) : null}
          <ContactStatusSection contactId={contact.id} defunct={!!defunctMap[contact.id]} />
          <DrawerSection>
            <DescriptionList>
              {draft ? null : <ContactTextItems contact={contact} />}
              <ContactRelationshipFields
                contact={contact}
                departments={departments}
                showCustomer={!draft}
                focusDepartment={focusDepartment}
                disabled={saving || !canEdit}
                onScope={(scope) => void save({ scope: scope || null }, 'Could not save scope', 'ContactDrawer.setScope')}
                onDepartment={(id) =>
                  void save(changeDepartment(contact, id, departments), 'Could not save department', 'ContactDrawer.setDepartment')
                }
              />
            </DescriptionList>
          </DrawerSection>
          <ContactActivity email={contact.email} meetings={contactMeetings} />
        </>
      ) : null}
      <RemoveContactDialog
        contact={contact}
        open={confirmingDelete && !!contact}
        onRemoved={() => { setConfirmingDelete(false); onClose() }}
        onClose={() => setConfirmingDelete(false)}
      />
      {/* Keyed by the kept contact so the dialog's search/selection state can
          never survive into a merge opened for a different contact. */}
      <MergeContactsDialog
        key={merging && contact ? contact.id : 'no-merge'}
        keep={merging ? contact : null}
        onClose={() => setMerging(false)}
        onMerged={() => setMerging(false)}
      />
    </DetailDrawer>
  )
}

function ContactActions({
  email,
  onEdit,
  onMerge,
  onDelete,
}: {
  email: string | null
  /** Left out for people who may not change contacts. */
  onEdit?: () => void
  /** Left out for people who may not merge contacts. */
  onMerge?: () => void
  /** Left out for people who may not archive contacts. */
  onDelete?: () => void
}) {
  return (
    <div className="flex gap-2">
      {onEdit ? (
        <Button variant="outline" onClick={onEdit}>
          <Pencil className="size-4" /> Edit
        </Button>
      ) : null}
      {onMerge ? (
        <Button variant="outline" onClick={onMerge}>Merge</Button>
      ) : null}
      {onDelete ? (
        <Button variant="outline" className="text-destructive hover:text-destructive" onClick={onDelete}>
          <Trash2 className="size-4" /> Delete
        </Button>
      ) : null}
      {email ? (
        <Button asChild>
          <a href={`mailto:${email}`} target="_blank" rel="noreferrer">
            <Mail className="size-4" /> Compose
          </a>
        </Button>
      ) : null}
    </div>
  )
}

function ContactTextItems({ contact }: { contact: CrmContact }) {
  return (
    <>
      <DescriptionItem term="Email">
        {contact.email ? (
          <a href={`mailto:${contact.email}`} className="text-primary hover:underline">
            {contact.email}
          </a>
        ) : '—'}
      </DescriptionItem>
      <DescriptionItem term="Phone">{contact.phone || '—'}</DescriptionItem>
      <DescriptionItem term="Title">{contact.job_title || '—'}</DescriptionItem>
    </>
  )
}

function RemoveContactDialog({
  contact,
  open,
  onRemoved,
  onClose,
}: {
  contact: CrmContact | null
  open: boolean
  onRemoved: () => void
  onClose: () => void
}) {
  const archiveContactMutation = useArchiveContactMutation()

  async function archive() {
    if (!contact) return
    try {
      await archiveContactMutation.mutateAsync(contact.id)
      toast.success(`${contact.name || 'Contact'} removed from lists`)
      onRemoved()
    } catch (error) {
      toast.error('Could not remove contact', { description: logError('ContactDrawer.archive', error) })
    }
  }

  return (
    <ConfirmDeleteDialog
      open={open}
      title="Remove this contact?"
      message={`${contact?.name || 'This contact'} will be hidden from all CRM lists. Nothing is deleted: their emails, meetings, notes and links stay put, and restoring is a database action.`}
      confirmLabel="Remove contact"
      pending={archiveContactMutation.isPending}
      onConfirm={() => void archive()}
      onClose={onClose}
    />
  )
}
