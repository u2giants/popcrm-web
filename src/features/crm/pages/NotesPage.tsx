import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { NotebookTabs, Plus } from 'lucide-react'
import { AppPage, ListBar } from '@/components/app/AppPage'
import { DataTable, type Column } from '@/components/app/DataTable'
import { Combobox, type ComboOption } from '@/components/app/Combobox'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { ErrorState } from '@/components/app/states'
import { CustomerRelationLogo } from '@/features/crm/components/CustomerRelationLogo'
import { RelationLabel } from '@/features/crm/components/RelationLabel'
import { useRecordSelection } from '@/features/crm/useRecordSelection'
import { RecordLinkNotice } from '@/features/crm/components/RecordLinkNotice'
import { crmFamilies } from '@/features/crm/queryKeys'
import { NoteDrawer } from '@/features/crm/components/NoteDrawer'
import { label, relatedName, textOf } from '@/features/crm/format'
import { customerPickerOptions, buildCustomerById } from '@/features/crm/customerOptions'
import { StatusBadge } from '@/components/app/StatusBadge'
import { listData, useCreateNoteMutation, useNotesQuery, useOpportunitiesQuery, useCustomerPickerQuery,
  useCustomerDisplayName,
} from '@/features/crm/queries'
import { logError } from '@/lib/errors'
import type { CrmNote } from '@/lib/types'

export function NotesPage() {
  const customerName = useCustomerDisplayName()
  const notesQuery = useNotesQuery(-1)
  const customersQuery = useCustomerPickerQuery(-1)
  const opportunitiesQuery = useOpportunitiesQuery(-1)
  const notes = listData(notesQuery.data)
  const customers = listData(customersQuery.data)
  const opportunities = listData(opportunitiesQuery.data)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState(false)
  const [selected, select, link] = useRecordSelection<CrmNote>('note', notes, {
    list: notesQuery,
    family: crmFamilies.notes,
  })
  const customerById = useMemo(() => buildCustomerById(customers), [customers])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return notes.filter(
      (n) => !q || textOf(n.title, n.body, n.action_items, customerName(n.customer), relatedName(n.opportunity)).includes(q),
    )
  }, [notes, query, customerName])

  const columns: Column<CrmNote>[] = [
    {
      key: 'title',
      header: 'Note',
      sortValue: (n) => n.title?.toLowerCase() ?? '',
      filterValue: (n) => n.title,
      className: 'w-full max-w-0',
      cell: (n) => (
        <div className="min-w-0">
          <div className="truncate font-medium text-foreground">{n.title || 'CRM note'}</div>
          <div className="truncate text-xs text-muted-foreground">{n.body || n.action_items}</div>
        </div>
      ),
    },
    {
      key: 'customer',
      header: 'Customer',
      hideBelow: 'md',
      sortValue: (n) => customerName(n.customer),
      filterValue: (n) => customerName(n.customer),
      cell: (n) => <CustomerRelationLogo value={n.customer} customerById={customerById} size={24} variant="token-name" />,
    },
    {
      key: 'opportunity',
      header: 'Opportunity',
      hideBelow: 'lg',
      sortValue: (n) => relatedName(n.opportunity),
      filterValue: (n) => relatedName(n.opportunity),
      cell: (n) => <RelationLabel value={n.opportunity} />,
    },
    {
      key: 'source',
      header: 'Source',
      hideBelow: 'lg',
      sortValue: (n) => n.source ?? '',
      filterValue: (n) => label(n.source),
      cell: (n) => n.source ? <StatusBadge tone="neutral" dot={false}>{label(n.source)}</StatusBadge> : '—',
    },
  ]

  return (
    <AppPage
      listBar={
        <ListBar
          title="Notes"
          subtitle="Manual and imported CRM notes"
          count={filtered.length}
          search={query}
          onSearch={setQuery}
          searchPlaceholder="Search title, body, action items…"
          actions={
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus className="size-4" /> New note
            </Button>
          }
        />
      }
    >
      <RecordLinkNotice link={link} />
      {notesQuery.isError ? (
        <ErrorState onRetry={() => void notesQuery.refetch()} />
      ) : (
        <DataTable
          resetKey={query}
          rows={filtered}
          columns={columns}
          getRowId={(n) => n.id}
          onRowClick={(n) => select(n)}
          loading={notesQuery.isPending}
          emptyIcon={<NotebookTabs className="size-5" />}
          emptyTitle="No notes yet"
          emptyDescription="Create a note to capture CRM context."
        />
      )}

      <NoteDrawer row={selected} onClose={() => select(null)} />
      <NewNoteDialog
        open={creating}
        onClose={() => setCreating(false)}
        customerOptions={customerPickerOptions(customers)}
        opportunityOptions={opportunities.map((o) => ({ value: o.id, label: o.name || 'Untitled program', hint: customerName(o.customer) }))}
      />
    </AppPage>
  )
}

function NewNoteDialog({
  open,
  onClose,
  customerOptions,
  opportunityOptions,
}: {
  open: boolean
  onClose: () => void
  customerOptions: ComboOption[]
  opportunityOptions: ComboOption[]
}) {
  const createNoteMutation = useCreateNoteMutation()
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [customerId, setCustomerId] = useState('')
  const [opportunity, setOpportunity] = useState('')
  const [busy, setBusy] = useState(false)

  function reset() {
    setTitle('')
    setBody('')
    setCustomerId('')
    setOpportunity('')
  }

  async function submit() {
    if (!title.trim() && !body.trim()) {
      toast.error('Add a title or body')
      return
    }
    setBusy(true)
    try {
      await createNoteMutation.mutateAsync({
        title: title.trim() || 'CRM note',
        body,
        source: 'MANUAL',
        customer: customerId || null,
        opportunity: opportunity || null,
      })
      toast.success('Note created')
      reset()
      onClose()
    } catch (error) {
      toast.error('Could not create note', { description: logError('NotesPage.createNote', error) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New note</DialogTitle>
          <DialogDescription>Capture a manual CRM note and optionally link it.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label>Title</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Note title" />
          </div>
          <div className="grid gap-1.5">
            <Label>Body</Label>
            <Textarea className="min-h-32" value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write a note…" />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label>Customer</Label>
              <Combobox options={customerOptions} value={customerId} onChange={setCustomerId} placeholder="Optional customer" />
            </div>
            <div className="grid gap-1.5">
              <Label>Opportunity</Label>
              <Combobox options={opportunityOptions} value={opportunity} onChange={setOpportunity} placeholder="Optional opportunity" />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>{busy ? 'Creating…' : 'Create note'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
