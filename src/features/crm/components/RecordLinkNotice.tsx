import { Button } from '@/components/ui/button'
import type { RecordLink } from '@/features/crm/useRecordSelection'

/** Says what became of a linked record that is not open (issue #130). */
export function RecordLinkNotice({ link }: { link: RecordLink }) {
  if (link.state === 'none' || link.state === 'found') return null
  return (
    <div
      role="status"
      className="mb-3 flex items-center justify-between gap-2 rounded-[10px] border bg-card px-3 py-2 text-[12.5px] text-foreground"
    >
      {link.state === 'loading' ? (
        <span className="text-muted-foreground">Opening the record…</span>
      ) : (
        <>
          <span>
            {link.state === 'missing'
              ? 'This record is no longer available.'
              : 'Could not load this record. Check your connection and try again.'}
          </span>
          <span className="flex shrink-0 gap-2">
            {link.state === 'failed' ? (
              <Button variant="outline" size="sm" onClick={link.retry}>
                Retry
              </Button>
            ) : null}
            <Button variant="outline" size="sm" onClick={link.dismiss}>
              Dismiss
            </Button>
          </span>
        </>
      )}
    </div>
  )
}
