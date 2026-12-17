import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { crmKeys } from '../queries'

export function BuyerExcelActions() {
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const client = useQueryClient()
  async function run(file?: File) {
    setBusy(true)
    try {
      const { exchange } = await import('../buyerExcel')
      const message = await exchange(file)
      if (message) toast.success(message)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to load CRM data.')
    } finally {
      if (file) void client.invalidateQueries({ queryKey: crmKeys.all })
      setBusy(false)
    }
  }
  return <>
    <Button disabled={busy} size="sm" variant="outline" title="Export buyers at active or potential customers" onClick={() => run()}>{busy ? 'Working…' : 'Export buyers'}</Button>
    <Button disabled={busy} size="sm" variant="outline" onClick={() => input.current?.click()}>Import buyer Excel</Button>
    <input hidden type="file" accept=".xlsx" ref={input} onChange={event => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (file) void run(file)
    }} />
  </>
}
