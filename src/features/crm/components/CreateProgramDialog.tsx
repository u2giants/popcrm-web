import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Input } from '@/components/ui/input'
import { Combobox } from '@/components/app/Combobox'
import { CreateDialogButtons, CreateDialogShell, FormField, selectClass } from '@/features/crm/components/CreateDialogShell'
import { listData, useCreateOpportunityMutation, useCustomerPickerQuery } from '@/features/crm/queries'
import { OPPORTUNITY_STAGES } from '@/features/crm/constants'
import { customerPickerOptions } from '@/features/crm/customerOptions'
import { logError } from '@/lib/errors'

// Adds a program through api.crm_create_opportunity, which enforces CRM write
// roles and requires an existing customer.
export function CreateProgramDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <CreateDialogShell open={open} onClose={onClose} title="New program" description="Start a customer program in the pipeline.">
      <ProgramForm onClose={onClose} />
    </CreateDialogShell>
  )
}

function ProgramForm({ onClose }: { onClose: () => void }) {
  const retailers = listData(useCustomerPickerQuery(-1).data)
  const createProgram = useCreateOpportunityMutation()
  const [name, setName] = useState('')
  const [retailerId, setRetailerId] = useState('')
  const [stage, setStage] = useState<string>(OPPORTUNITY_STAGES[0])
  const [amount, setAmount] = useState('')
  const [closeDate, setCloseDate] = useState('')

  const customerOptions = useMemo(() => customerPickerOptions(retailers), [retailers])

  const amountNumber = amount.trim() === '' ? null : Number(amount)
  const amountLooksWrong = amountNumber !== null && (Number.isNaN(amountNumber) || amountNumber < 0)
  const canSave = !!name.trim() && !!retailerId && !amountLooksWrong && !createProgram.isPending

  async function save() {
    if (!canSave) return
    try {
      const created = await createProgram.mutateAsync({
        name: name.trim(),
        company_id: retailerId,
        stage,
        amount: amountNumber,
        close_date: closeDate || null,
      })
      toast.success(`${created.name || name.trim()} added to ${labelStage(stage)}`)
      onClose()
    } catch (error) {
      toast.error('Could not add program', { description: logError('CreateProgramDialog.save', error) })
    }
  }

  const labelStage = (s: string) => s.replace(/_/g, ' ').toLowerCase()

  return (
    <>
      <div className="grid gap-3">
        <FormField label="Name" htmlFor="np-name">
          <Input
            id="np-name"
            value={name}
            autoFocus
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && canSave) void save() }}
          />
        </FormField>
        <FormField label="Customer">
          <Combobox options={customerOptions} value={retailerId} onChange={setRetailerId} placeholder="Select customer" />
        </FormField>
        <div className="grid gap-3 sm:grid-cols-3">
          <FormField label="Stage" htmlFor="np-stage">
            <select id="np-stage" className={selectClass} value={stage} onChange={(e) => setStage(e.target.value)}>
              {OPPORTUNITY_STAGES.map((s) => (
                <option key={s} value={s}>{s.replace(/_/g, ' ').toLowerCase()}</option>
              ))}
            </select>
          </FormField>
          <FormField label="Amount" htmlFor="np-amount" error={amountLooksWrong && 'Numbers only.'}>
            <Input
              id="np-amount"
              inputMode="decimal"
              value={amount}
              aria-invalid={amountLooksWrong}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
            />
          </FormField>
          <FormField label="Close date" htmlFor="np-close">
            <Input id="np-close" type="date" value={closeDate} onChange={(e) => setCloseDate(e.target.value)} />
          </FormField>
        </div>
      </div>

      <CreateDialogButtons
        label="Add program"
        pending={createProgram.isPending}
        canSave={canSave}
        onSave={save}
        onClose={onClose}
      />
    </>
  )
}
