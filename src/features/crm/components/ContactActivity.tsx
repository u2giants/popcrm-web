import { DrawerSection } from '@/components/app/DetailDrawer'
import { formatDate, relatedName } from '@/features/crm/format'
import { useEmailsForQuery } from '@/features/crm/queries'
import type { CrmMeetingNote } from '@/lib/types'

/** This contact's recent email and meetings. */
export function ContactActivity({ email, meetings }: { email: string | null; meetings: CrmMeetingNote[] }) {
  // This contact's own email history by sender address (#40): the bare stored
  // address the old filter compared against, however old the emails are. No
  // email on the contact -> no scoped query at all.
  const emailsQuery = useEmailsForQuery(email ? { sender: email.trim().toLowerCase() } : null, 6)

  return (
    <>
      <DrawerSection title="Recent email">
        {emailsQuery.isError ? (
          // A failed load must not read as "no email from this address"
          // (#58 rule) — that false negative is exactly what #40 fixed.
          <p className="text-[12px] text-destructive">
            Could not load this contact’s email.{' '}
            <button type="button" className="underline underline-offset-2" onClick={emailsQuery.refetch}>
              Retry
            </button>
          </p>
        ) : emailsQuery.rows.length ? (
          <ul className="divide-y rounded-[8px] border">
            {emailsQuery.rows.map((e) => (
              <li key={e.id} className="px-[11px] py-[8px]">
                <div className="truncate text-[12.5px] font-[500] text-foreground">
                  {e.subject || '(no subject)'}
                </div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {relatedName(e.retailer)}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12px] text-muted-foreground">No email from this address.</p>
        )}
      </DrawerSection>

      <DrawerSection title="Meetings">
        {meetings.length ? (
          <ul className="divide-y rounded-[8px] border">
            {meetings.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-2 px-[11px] py-[8px]">
                <div className="min-w-0">
                  <div className="truncate text-[12.5px] font-[500] text-foreground">
                    {m.name || 'Meeting'}
                  </div>
                  {m.participants ? (
                    <div className="truncate text-[11px] text-muted-foreground">{m.participants}</div>
                  ) : null}
                </div>
                <span className="shrink-0 text-[11px] text-muted-foreground">{formatDate(m.date)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12px] text-muted-foreground">No meetings linked.</p>
        )}
      </DrawerSection>
    </>
  )
}
