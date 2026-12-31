import { useMemo, useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/auth/auth'
import { ConfirmDeleteDialog } from '@/components/app/ConfirmDeleteDialog'
import { DataTable, type Column } from '@/components/app/DataTable'
import { ErrorState } from '@/components/app/states'
import { Button } from '@/components/ui/button'
import type { MeetingDecision, UnsureMeeting } from '@/features/crm/api'
import { formatDate, textOf } from '@/features/crm/format'
import { useDecideMeetingMutation, useUnsureMeetingsQuery } from '@/features/crm/queries'
import { logError } from '@/lib/errors'

// Who may change a meeting. This only decides whether the buttons show; the
// worker checks the same roles before it saves (workers/lib/meeting-decisions.mjs).
const DECIDING_ROLES = ['administrator', 'sales', 'licensing']

/**
 * Meetings that wait for a person because it was not clear that they belong in
 * the CRM (issue #178). They are not in the CRM yet, so no summary is shown.
 */
export function UnsureMeetings({ search }: { search: string }) {
  const unsure = useUnsureMeetingsQuery()
  const decide = useDecideMeetingMutation()
  const { user } = useAuth()
  const mayDecide = (user?.roles ?? []).some((role) => DECIDING_ROLES.includes(role))
  const [leavingOut, setLeavingOut] = useState<UnsureMeeting | null>(null)
  const meetings = useMemo(() => unsure.data?.meetings ?? [], [unsure.data])
  const total = unsure.data?.total ?? 0
  const rows = useMemo(() => {
    const wanted = search.trim().toLowerCase()
    return wanted ? meetings.filter((m) => textOf(m.title, m.participants, m.reason).includes(wanted)) : meetings
  }, [meetings, search])

  async function answer(meeting: UnsureMeeting, verdict: MeetingDecision) {
    try {
      await decide.mutateAsync({ meetingId: meeting.id, verdict })
      toast.success(verdict === 'keep' ? 'Meeting kept' : 'Meeting left out', {
        description: verdict === 'keep' ? 'It will appear in Meetings in a few minutes.' : 'It stays out of the CRM.',
      })
    } catch (error) {
      toast.error('Could not save your answer', { description: logError('UnsureMeetings.answer', error) })
    } finally {
      setLeavingOut(null)
    }
  }

  const columns: Column<UnsureMeeting>[] = [
    {
      key: 'date',
      header: 'Date',
      headerSearch: false,
      sortValue: (m) => m.date ?? '',
      className: 'whitespace-nowrap text-muted-foreground',
      cell: (m) => formatDate(m.date),
    },
    {
      key: 'title',
      header: 'Meeting',
      sortValue: (m) => m.title?.toLowerCase() ?? '',
      className: 'w-full max-w-0',
      cell: (m) => (
        <div className="min-w-0">
          <div className="truncate font-medium text-foreground" title={m.title ?? undefined}>
            {m.title || 'Title could not be loaded'}
          </div>
          <div className="truncate text-xs text-muted-foreground" title={m.participants}>{m.participants}</div>
          {/* The reason has its own column where there is room for one. */}
          <div className="whitespace-normal text-xs text-muted-foreground md:hidden">{m.reason}</div>
        </div>
      ),
    },
    {
      key: 'reason',
      header: 'Why it is unsure',
      headerSearch: false,
      hideBelow: 'md',
      sortValue: (m) => m.reason,
      cell: (m) => <div className="min-w-[200px] max-w-[320px] whitespace-normal">{m.reason}</div>,
    },
  ]
  if (mayDecide) {
    columns.push({
      key: 'answer',
      header: 'Your answer',
      minWidth: 190,
      cell: (m) => (
        <div className="flex flex-col gap-1.5 sm:flex-row">
          <Button
            size="sm"
            variant="outline"
            disabled={decide.isPending}
            aria-label={`Keep ${m.title || 'this meeting'}`}
            onClick={() => void answer(m, 'keep')}
          >
            Keep
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={decide.isPending}
            aria-label={`Leave out ${m.title || 'this meeting'}`}
            onClick={() => setLeavingOut(m)}
          >
            Leave out
          </Button>
        </div>
      ),
    })
  }

  if (unsure.isError) return <ErrorState onRetry={() => void unsure.refetch()} />
  return (
    <>
      <p className="pb-[10px] text-[12.5px] text-muted-foreground">
        These meetings are not in the CRM. Keep the ones that belong here.
        {total > meetings.length ? ` Showing the newest ${meetings.length} of ${total}.` : ''}
      </p>
      <DataTable
        resetKey={search}
        rows={rows}
        columns={columns}
        getRowId={(m) => m.id}
        loading={unsure.isPending}
        emptyIcon={<CalendarDays className="size-5" />}
        emptyTitle={meetings.length ? 'No meetings match' : 'No unsure meetings'}
        emptyDescription={meetings.length ? 'Adjust your search.' : 'Every meeting has been sorted.'}
        initialSort={{ key: 'date', dir: 'desc' }}
      />
      <ConfirmDeleteDialog
        open={leavingOut !== null}
        title="Leave this meeting out?"
        message="It will not go into the CRM, and it leaves this list. The recording stays in Fireflies."
        detail={leavingOut?.title ?? undefined}
        confirmLabel="Leave out"
        pendingLabel="Saving…"
        pending={decide.isPending}
        onConfirm={() => { if (leavingOut) void answer(leavingOut, 'leave_out') }}
        onClose={() => setLeavingOut(null)}
      />
    </>
  )
}
