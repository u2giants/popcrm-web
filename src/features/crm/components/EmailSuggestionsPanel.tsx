import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Check, Inbox, X } from 'lucide-react'
import { ErrorState } from '@/components/app/states'
import { Button } from '@/components/ui/button'
import { methodLabel } from '@/features/crm/emailRouting'
import { formatDateTime, textOf } from '@/features/crm/format'
import { listData, useDecideEmailSuggestionMutation, useEmailSuggestionsQuery } from '@/features/crm/queries'
import { logError } from '@/lib/errors'
import type { CrmEmailSuggestion } from '@/lib/types'

/** Proposed customers and programs. Nothing here is filed until a person accepts it. */
export function EmailSuggestionsPanel({ query }: { query: string }) {
  const suggestions = useEmailSuggestionsQuery()
  const decide = useDecideEmailSuggestionMutation()
  const [saving, setSaving] = useState<ReadonlySet<string>>(new Set())
  const all = listData(suggestions.data)
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return all.filter((row) => !q || textOf(
      row.subject, row.sender, row.suggested.company?.name, row.suggested.department?.name, row.suggested.program?.name,
    ).includes(q))
  }, [all, query])

  async function save(row: CrmEmailSuggestion, accept: boolean) {
    setSaving((ids) => new Set(ids).add(row.id))
    try {
      await decide.mutateAsync({ row, accept })
      toast.success(accept ? 'Email filed' : 'Suggestion rejected')
    } catch (error) {
      toast.error('Could not save your choice', { description: logError('EmailSuggestionsPanel.save', error) })
    } finally {
      setSaving((ids) => new Set([...ids].filter((id) => id !== row.id)))
    }
  }

  if (suggestions.isError) return <ErrorState onRetry={() => void suggestions.refetch()} />
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">Confirm before filing.</span>{' '}
        These emails are not filed under the suggested customer or program yet. Accept files the email there. Reject
        leaves it where it is and does not offer the same suggestion again.
      </p>
      {rows.length ? (
        <ul className="divide-y rounded-[12px] border bg-card" aria-label="Suggestions">
          {rows.map((row) => {
            const subject = row.subject || '(no subject)'
            const { company, department, program } = row.suggested
            return (
              <li key={row.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
                <div className="min-w-0 flex-1 basis-64">
                  <div className="truncate text-sm font-medium text-foreground">{subject}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {row.sender || 'Unknown sender'} · {formatDateTime(row.received_at)}
                  </div>
                  {row.body_preview ? <div className="truncate text-xs text-muted-foreground">{row.body_preview}</div> : null}
                </div>
                <div className="min-w-0 basis-64">
                  <div className="truncate text-sm text-foreground">
                    {[company, department, program].flatMap((level) => (level ? [level.name || 'Untitled'] : [])).join(' → ')}
                  </div>
                  {row.method ? <div className="truncate text-xs text-muted-foreground">Found by: {methodLabel(row.method)}</div> : null}
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" disabled={saving.has(row.id)} aria-label={`Reject suggestion for ${subject}`} onClick={() => void save(row, false)}>
                    <X className="size-[13px]" /> Reject
                  </Button>
                  <Button size="sm" disabled={saving.has(row.id)} aria-label={`Accept suggestion for ${subject}`} onClick={() => void save(row, true)}>
                    <Check className="size-[13px]" /> Accept
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="flex flex-col items-center gap-2 rounded-[12px] border bg-card px-4 py-12 text-sm text-muted-foreground">
          <Inbox className="size-5" />
          {suggestions.isPending ? 'Loading suggestions…' : query ? 'No suggestions match your search.' : 'No suggestions are waiting.'}
        </div>
      )}
    </div>
  )
}
