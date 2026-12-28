import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { logError } from '@/lib/errors'
import { refreshEverything } from '../cacheMap'
import { useCanEditCustomers } from '../customerEditRights'
import { ConfirmDeleteDialog } from '@/components/app/ConfirmDeleteDialog'

export function BuyerExcelActions() {
  const canEdit = useCanEditCustomers()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [question, setQuestion] = useState<{ count: number; answer: (confirmed: boolean) => void } | null>(null)
  const client = useQueryClient()
  const confirmChanges = (count: number) => new Promise<boolean>(answer => setQuestion({ count, answer }))
  function reply(confirmed: boolean) {
    question?.answer(confirmed)
    setQuestion(null)
  }
  async function run(file?: File) {
    setBusy(true)
    try {
      const { exchange } = await import('../buyerExcel')
      const message = await exchange(file && { file, confirmChanges })
      if (message) toast.success(message)
    } catch (error) {
      logError('BuyerExcelActions.run', error)
      toast.error(error instanceof Error ? error.message : 'Unable to load CRM data.')
    } finally {
      if (file) refreshEverything(client)
      setBusy(false)
    }
  }
  return <>
    <Button disabled={busy} size="sm" variant="outline" title="Export buyers at active or potential customers" onClick={() => run()}>{busy ? 'Working…' : 'Export buyers'}</Button>
    {canEdit ? <Button disabled={busy} size="sm" variant="outline" onClick={() => input.current?.click()}>Import buyer Excel</Button> : null}
    {canEdit ? <input hidden type="file" accept=".xlsx" ref={input} onChange={event => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (file) void run(file)
    }} /> : null}
    {question ? <ConfirmDeleteDialog
      open
      title="Update department assignments?"
      message={`This changes the department of ${question.count} ${question.count === 1 ? 'buyer' : 'buyers'}.`}
      confirmLabel="Update departments"
      onConfirm={() => reply(true)}
      onClose={() => reply(false)}
    /> : null}
  </>
}
