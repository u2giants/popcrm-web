import { useMemo, useState, useRef } from 'react'
import { toast } from 'sonner'
import {
  ChevronLeft,
  Link2,
  Maximize2,
  Minimize2,
  Trash2,
  X,
  Sparkles,
  Send,
  FileText,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { ConfirmDeleteDialog } from '@/components/app/ConfirmDeleteDialog'
import { askOpportunityAi } from '@/features/crm/api'
import {
  listData,
  useArchiveOpportunityMutation,
  useCreateNoteMutation,
  useEmailsForQuery,
  useMeetingsQuery,
  useNotesQuery,
  useSetOpportunityStageMutation,
  useTasksQuery,
} from '@/features/crm/queries'
import { OPPORTUNITY_STAGES, stageChipClass } from '@/features/crm/constants'
import { useCanEditDepartmentsAndPrograms } from '@/features/crm/customerEditRights'
import { formatDate, formatAmount, idOf, label, relatedName } from '@/features/crm/format'
import { cn } from '@/lib/utils'
import { NameAvatar } from '@/components/app/NameAvatar'
import { logError } from '@/lib/errors'
import type { CrmOpportunity } from '@/lib/types'

// Toasts sit outside the dialog and, while it is open, let clicks through to its
// backdrop, so the event target cannot tell them apart; compare positions.
function isOnToast({ clientX, clientY }: { clientX: number; clientY: number }) {
  return [...document.querySelectorAll('[data-sonner-toast]')].some((toast) => {
    const box = toast.getBoundingClientRect()
    return clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom
  })
}

export function OpportunityModal({
  row,
  onClose,
}: {
  row: CrmOpportunity | null
  onClose: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  // Opened from a row or card, not a DialogTrigger, so the shared dialog has
  // nothing to return focus to on close; remember what had it.
  const opener = useRef<HTMLElement | null>(null)

  if (!row) return null

  function close() {
    setExpanded(false)
    onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) close() }}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="flex max-w-none flex-col gap-0 overflow-hidden border-0 bg-card p-0 shadow-[var(--shadow-lg)] sm:max-w-none"
        style={{
          width: expanded ? '100vw' : 'min(1160px, 96vw)',
          height: expanded ? '100vh' : 'min(880px, 92vh)',
          borderRadius: expanded ? 0 : 16,
          transition: 'width 180ms ease, height 180ms ease, border-radius 180ms ease',
        }}
        onOpenAutoFocus={(e) => {
          const active = document.activeElement
          const content = e.currentTarget as HTMLElement | null
          if (active instanceof HTMLElement && !content?.contains(active)) opener.current = active
        }}
        onPointerDownOutside={(e) => {
          // Clicking a toast must not close the window and lose an unsent comment.
          if (isOnToast(e.detail.originalEvent)) e.preventDefault()
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          opener.current?.focus()
        }}
      >
        {/* Keyed by the program: an unsent comment or the last AI answer must
            not carry over to another program (#59) — sendComment posts to
            row.id, so a leaked draft would land on the wrong program. */}
        <ModalInner key={row.id} row={row} onClose={close} expanded={expanded} onToggleExpand={() => setExpanded((e) => !e)} />
      </DialogContent>
    </Dialog>
  )
}

function ModalInner({
  row,
  onClose,
  expanded,
  onToggleExpand,
}: {
  row: CrmOpportunity
  onClose: () => void
  expanded: boolean
  onToggleExpand: () => void
}) {
  // This program's own email count from the server (#40): the full-history
  // total, not the matched rows inside the company-wide newest-500 feed.
  const emailsQuery = useEmailsForQuery({ opportunityId: row.id }, 1)
  const meetings = useMeetingsQuery(-1).data
  const notesData = useNotesQuery(-1).data
  const tasksData = useTasksQuery(-1).data
  const notes = listData(notesData)
  const tasks = listData(tasksData)
  const createNoteMutation = useCreateNoteMutation()
  const setStageMutation = useSetOpportunityStageMutation()
  const archiveMutation = useArchiveOpportunityMutation()
  const canEdit = useCanEditDepartmentsAndPrograms()
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [stage, setStage] = useState(row.stage || OPPORTUNITY_STAGES[0])
  const [composerText, setComposerText] = useState('')
  const [sending, setSending] = useState(false)
  const [aiQuestion, setAiQuestion] = useState('')
  const [aiAnswer, setAiAnswer] = useState('')
  const [asking, setAsking] = useState(false)
  const aiRef = useRef<HTMLDivElement>(null)
  const questionRef = useRef<HTMLInputElement>(null)

  const programNotes = useMemo(() => notes.filter((n) => idOf(n.opportunity) === row.id), [notes, row.id])
  const programTasks = useMemo(() => tasks.filter((t) => idOf(t.opportunity) === row.id), [tasks, row.id])
  const relatedNotes = programNotes.slice(0, 20)
  const relatedTasks = programTasks.slice(0, 10)

  // null (rendered '—') when a count could not be read — never a false 0.
  // Meeting notes have no program link, so the honest count is customer-wide
  // and is labeled that way (#59) — and never counted when the program has no
  // customer, which would match every no-customer meeting.
  const customerId = idOf(row.retailer)
  const related = {
    emails: emailsQuery.isError ? null : emailsQuery.total,
    meetings: customerId && meetings ? meetings.filter((m) => idOf(m.retailer) === customerId).length : null,
    notes: notesData ? programNotes.length : null,
    tasks: tasksData ? programTasks.length : null,
  }
  const activityCount = related.notes === null || related.tasks === null ? null : related.notes + related.tasks

  async function askAi() {
    if (asking) return
    const question = aiQuestion.trim()
    if (!question) {
      questionRef.current?.focus()
      return
    }
    setAiQuestion(question)
    setAsking(true)
    setAiAnswer('')
    try {
      const answer = await askOpportunityAi(row.id, question)
      setAiAnswer(answer || 'No answer returned.')
      requestAnimationFrame(() => aiRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }))
    } catch (error) {
      toast.error('AI answer failed', { description: logError('OpportunityModal.askAi', error) })
    } finally {
      setAsking(false)
    }
  }

  async function remove() {
    try {
      await archiveMutation.mutateAsync(row.id)
      toast.success(`${row.name || 'Program'} removed from the pipeline`)
      setConfirmingDelete(false)
      onClose()
    } catch (error) {
      toast.error('Could not remove program', { description: logError('OpportunityModal.remove', error) })
    }
  }

  function share() {
    const url = `${window.location.origin}/pipeline?opportunity=${row.id}`
    navigator.clipboard.writeText(url).then(
      () => toast.success('Link copied to clipboard'),
      () => toast.error('Could not copy link'),
    )
  }

  async function sendComment() {
    const body = composerText.trim()
    if (!body || sending) return
    setSending(true)
    setComposerText('')
    try {
      await createNoteMutation.mutateAsync({
        title: 'Comment',
        body,
        opportunity: row.id,
        retailer: typeof row.retailer === 'string' ? row.retailer : row.retailer?.id ?? null,
        source: 'MANUAL',
      })
    } catch (error) {
      toast.error('Could not save comment', { description: logError('OpportunityModal.sendComment', error) })
      setComposerText(body)
    } finally {
      setSending(false)
    }
  }

  async function changeStage(next: string) {
    const prev = stage
    setStage(next)
    try {
      await setStageMutation.mutateAsync({ id: row.id, stage: next })
      toast.success(`Stage → ${label(next)}`)
    } catch (error) {
      setStage(prev)
      toast.error('Could not update stage', { description: logError('OpportunityModal.changeStage', error) })
    }
  }

  return (
    <>
      {/* Top bar */}
      <div className="flex h-[48px] shrink-0 items-center gap-[8px] border-b bg-card px-[16px]">
        <button
          onClick={onClose}
          className="flex size-[28px] items-center justify-center rounded-[7px] text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label="Back"
        >
          <ChevronLeft className="size-[16px]" />
        </button>
        <span className="text-[12px] text-muted-foreground">
          POP Creations
          <span className="mx-[5px] opacity-40">▸</span>
          Pipeline
          <span className="mx-[5px] opacity-40">▸</span>
          <span className="text-foreground">{label(stage)}</span>
        </span>

        <div className="flex-1" />

        {/* Ask AI */}
        <button
          onClick={() => void askAi()}
          className="flex h-[28px] items-center gap-[5px] rounded-[7px] px-[9px] text-[12px] font-[550] transition-colors hover:bg-accent"
          style={{ color: 'var(--chart-5)' }}
        >
          <Sparkles className="size-[13px]" />
          <span className="hidden sm:inline">Ask AI</span>
        </button>

        {/* Share */}
        <button
          onClick={share}
          className="flex size-[28px] items-center justify-center rounded-[7px] text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label="Copy link"
          title="Copy link"
        >
          <Link2 className="size-[14px]" />
        </button>

        {/* Delete (archive): hidden from lists, recoverable */}
        {canEdit ? (
          <button
            onClick={() => setConfirmingDelete(true)}
            className="flex size-[28px] items-center justify-center rounded-[7px] text-muted-foreground hover:bg-accent hover:text-destructive"
            aria-label="Delete"
            title="Remove this program"
          >
            <Trash2 className="size-[14px]" />
          </button>
        ) : null}

        {/* Expand / collapse */}
        <button
          onClick={onToggleExpand}
          className="flex size-[28px] items-center justify-center rounded-[7px] text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label={expanded ? 'Collapse' : 'Expand'}
          title={expanded ? 'Collapse' : 'Expand to full screen'}
        >
          {expanded ? <Minimize2 className="size-[14px]" /> : <Maximize2 className="size-[14px]" />}
        </button>

        {/* Close */}
        <button
          onClick={onClose}
          className="flex size-[28px] items-center justify-center rounded-[7px] text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label="Close"
        >
          <X className="size-[15px]" />
        </button>
      </div>

      {/* Body: left main + right activity. Below lg only the Ask AI box of the
          activity pane shows, under the main pane. */}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Left pane */}
        <ScrollArea className="min-h-0 flex-1">
          <div className="px-[32px] py-[24px]">
            {/* Record header */}
            <div className="mb-[20px]">
              <div className="mb-[8px] flex items-center gap-[8px]">
                <span className={cn('rounded-full px-[8px] py-[3px] text-[11px] font-[600]', stageChipClass(stage))}>
                  Program
                </span>
              </div>
              <DialogTitle asChild className="text-[24px] font-[700] leading-tight tracking-[-0.025em] text-foreground">
                <h1>{row.name || 'Untitled program'}</h1>
              </DialogTitle>
              <p className="mt-[4px] text-[13px] text-muted-foreground">
                {relatedName(row.retailer)}
                {relatedName(row.department) !== '—' ? ` · ${relatedName(row.department)}` : ''}
              </p>
            </div>

            {/* AI summary callout */}
            {row.ai_summary || aiAnswer ? (
              <div
                ref={aiRef}
                className="mb-[20px] flex gap-[10px] rounded-[10px] border p-[14px]"
                style={{ background: 'color-mix(in oklch, var(--chart-5) 8%, var(--card))', borderColor: 'color-mix(in oklch, var(--chart-5) 30%, transparent)' }}
              >
                <Sparkles className="mt-[1px] size-[14px] shrink-0" style={{ color: 'var(--chart-5)' }} />
                <div className="min-w-0 flex-1">
                  {row.ai_summary ? <p className="mb-[5px] text-[11.5px] font-[650] text-muted-foreground">AI-generated summary</p> : null}
                  {row.ai_summary ? <p className="text-[12.5px] leading-relaxed text-foreground">{row.ai_summary}</p> : null}
                  {aiAnswer ? (
                    <div className={cn('whitespace-pre-wrap text-[12.5px] leading-relaxed text-foreground', row.ai_summary ? 'mt-[10px] border-t pt-[10px]' : '')}>
                      <p className="mb-[5px] text-[11.5px] font-[650] text-muted-foreground">{aiQuestion}</p>
                      {aiAnswer}
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}

            {/* Properties grid */}
            <section className="mb-[20px]">
              <h3 className="mb-[10px] text-[11.5px] font-[650] uppercase tracking-[0.05em] text-muted-foreground">
                Details
              </h3>
              <div className="grid gap-x-[24px] gap-y-[2px] sm:grid-cols-2">
                {[
                  ['Stage', <span className={cn('rounded-full px-[7px] py-[2px] text-[11px] font-[600]', stageChipClass(stage))}>{label(stage)}</span>],
                  ['Customer', relatedName(row.retailer)],
                  ['Department', relatedName(row.department)],
                  ['Poppim project', relatedName(row.project)],
                  ['Program type', label(row.program_type)],
                  ['Season / year', row.season_year],
                  ['Division', row.division],
                  ['Close date', formatDate(row.close_date)],
                  ['Est. value', formatAmount(row.amount)],
                  ['Hard delivery', formatDate(row.hard_delivery_date)],
                  ['Factory', relatedName(row.factory)],
                ].map(([term, value]) => (
                  <div key={String(term)} className="flex items-baseline gap-[8px] py-[5px]">
                    <span className="w-[130px] shrink-0 text-[11.5px] text-muted-foreground">{term}</span>
                    <span className="min-w-0 flex-1 text-[12.5px] font-[500] text-foreground">{value || '—'}</span>
                  </div>
                ))}
              </div>
            </section>

            {/* Reference numbers */}
            {(row.production_po_number || row.sales_order_number) ? (
              <section className="mb-[20px]">
                <h3 className="mb-[10px] text-[11.5px] font-[650] uppercase tracking-[0.05em] text-muted-foreground">
                  Reference
                </h3>
                <div className="rounded-[8px] border bg-muted/30 px-[14px] py-[10px] font-mono text-[12px] text-muted-foreground">
                  {row.production_po_number ? <div>PO: {row.production_po_number}</div> : null}
                  {row.sales_order_number ? <div>SO: {row.sales_order_number}</div> : null}
                </div>
              </section>
            ) : null}

            {/* Related activity */}
            <section className="mb-[20px]">
              <h3 className="mb-[10px] text-[11.5px] font-[650] uppercase tracking-[0.05em] text-muted-foreground">
                Related activity
              </h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  ['Emails', related.emails],
                  ['Customer meetings', related.meetings],
                  ['Notes', related.notes],
                  ['Tasks', related.tasks],
                ].map(([name, count]) => (
                  <div key={name} className="rounded-md border bg-card px-3 py-2 text-center">
                    <div className="text-lg font-semibold tabular-nums">{count ?? '—'}</div>
                    <div className="text-xs text-muted-foreground">{name}</div>
                  </div>
                ))}
              </div>
            </section>

            {/* Move stage */}
            {canEdit ? (
              <section>
                <h3 className="mb-[10px] text-[11.5px] font-[650] uppercase tracking-[0.05em] text-muted-foreground">
                  Move stage
                </h3>
                <div className="flex flex-wrap gap-[6px]">
                  {OPPORTUNITY_STAGES.map((s) => (
                    <button
                      key={s}
                      onClick={() => changeStage(s)}
                      disabled={setStageMutation.isPending}
                      className={cn(
                        'rounded-full px-[10px] py-[4px] text-[11.5px] font-[600] transition-all',
                        stageChipClass(s),
                        s === stage
                          ? 'ring-2 ring-offset-1 ring-offset-card ring-current opacity-100'
                          : 'opacity-50 hover:opacity-80',
                      )}
                    >
                      {label(s)}
                    </button>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        </ScrollArea>

        {/* Right activity pane */}
        <div className="flex shrink-0 flex-col bg-background lg:w-[376px] lg:border-l">
          <div className="hidden shrink-0 items-center gap-[8px] border-b px-[16px] py-[11px] lg:flex">
            <span className="text-[13px] font-[650] tracking-[-0.005em] text-foreground">Activity</span>
            <span className="rounded-full bg-muted px-[6px] py-[1px] text-[11px] tabular-nums text-muted-foreground">
              {activityCount ?? '—'}
            </span>
          </div>

          <ScrollArea className="hidden min-h-0 flex-1 lg:block">
            <div className="flex flex-col gap-0 px-[16px] py-[12px]">
              {/* System event */}
              <ActivityEvent icon="▸" text={`Created program "${row.name || 'Untitled'}"`} time="" />
              {stage !== (row.stage || OPPORTUNITY_STAGES[0]) ? (
                <ActivityEvent icon="↗" text={`Stage → ${label(stage)}`} time="just now" />
              ) : null}
              {row.ai_summary ? (
                <ActivityEvent icon="✦" text="AI summary generated" time="" />
              ) : null}

              {/* Related notes */}
              {relatedNotes.map((note) => (
                <ActivityNote
                  key={note.id}
                  title={note.title || 'Note'}
                  body={note.body || note.action_items || ''}
                />
              ))}

              {/* Related tasks */}
              {relatedTasks.map((task) => (
                <ActivityTask
                  key={task.id}
                  title={task.title || 'Task'}
                  status={task.status}
                />
              ))}

              {activityCount === 0 ? (
                <p className="py-6 text-center text-[12px] text-muted-foreground">
                  No activity yet for this program.
                </p>
              ) : null}
            </div>
          </ScrollArea>

          {/* Composer */}
          <div className="shrink-0 border-t bg-background px-[14px] py-[12px]">
            <div className="flex items-center gap-[8px] lg:mb-[8px]">
              <Sparkles className="size-[14px] shrink-0" style={{ color: 'var(--chart-5)' }} />
              <div className="flex min-h-[34px] flex-1 items-center rounded-[9px] border bg-card px-[10px]">
                <input
                  ref={questionRef}
                  value={aiQuestion}
                  onChange={(e) => setAiQuestion(e.target.value)}
                  placeholder="Ask AI"
                  className="flex-1 bg-transparent text-[12.5px] placeholder:text-muted-foreground focus:outline-none"
                  disabled={asking}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void askAi()
                    }
                  }}
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={!aiQuestion.trim() || asking}
                onClick={() => void askAi()}
              >
                {asking ? 'Asking...' : 'Ask'}
              </Button>
            </div>
            <div className="hidden items-end gap-[8px] lg:flex">
              <NameAvatar name="You" size={26} />
              <div className="flex min-h-[36px] flex-1 items-center rounded-[9px] border bg-card px-[10px]">
                <input
                  value={composerText}
                  onChange={(e) => setComposerText(e.target.value)}
                  placeholder="Add a comment…"
                  className="flex-1 bg-transparent text-[12.5px] placeholder:text-muted-foreground focus:outline-none"
                  disabled={sending}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      void sendComment()
                    }
                  }}
                />
              </div>
              <Button
                size="icon-sm"
                disabled={!composerText.trim() || sending}
                onClick={sendComment}
                aria-label="Send"
              >
                <Send className="size-[13px]" />
              </Button>
            </div>
          </div>
        </div>
      </div>
      <ConfirmDeleteDialog
        open={confirmingDelete}
        title="Remove this program?"
        message={`"${row.name || 'This program'}" will be hidden from the pipeline. Its notes, tasks and links stay put; restoring is a database action.`}
        confirmLabel="Remove program"
        pending={archiveMutation.isPending}
        onConfirm={() => void remove()}
        onClose={() => setConfirmingDelete(false)}
      />
    </>
  )
}

function ActivityEvent({ icon, text, time }: { icon: string; text: string; time: string }) {
  return (
    <div className="flex items-start gap-[8px] py-[5px]">
      <span className="mt-[1px] flex size-[20px] shrink-0 items-center justify-center text-[11px] text-muted-foreground">
        {icon}
      </span>
      <p className="flex-1 text-[12px] text-muted-foreground">{text}</p>
      {time ? <span className="shrink-0 text-[11px] text-muted-foreground/60">{time}</span> : null}
    </div>
  )
}

function ActivityNote({ title, body }: { title: string; body: string }) {
  return (
    <div className="my-[4px] rounded-[8px] border bg-card p-[10px]">
      <div className="flex items-center gap-[6px]">
        <FileText className="size-[12px] text-muted-foreground" />
        <span className="text-[12px] font-[600] text-foreground">{title}</span>
      </div>
      {body ? (
        <p className="mt-[4px] line-clamp-2 text-[11.5px] text-muted-foreground">{body}</p>
      ) : null}
    </div>
  )
}

function ActivityTask({ title, status }: { title: string; status: string | null }) {
  return (
    <div className="my-[4px] flex items-center gap-[8px] rounded-[8px] border bg-card px-[10px] py-[8px]">
      <span
        className="size-[10px] shrink-0 rounded-full border-2"
        style={{ borderColor: status === 'DONE' ? 'var(--chip-success-fg)' : 'var(--border-strong)' }}
      />
      <span className="flex-1 text-[12px] text-foreground">{title}</span>
      {status ? (
        <span className="text-[11px] text-muted-foreground">{label(status)}</span>
      ) : null}
    </div>
  )
}
