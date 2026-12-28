import { useMemo, useState } from 'react'
import { Save } from 'lucide-react'
import { toast } from 'sonner'
import { SectionHeader } from '@/components/app/AppPage'
import { Combobox, type ComboOption } from '@/components/app/Combobox'
import { ErrorState, LoadingState } from '@/components/app/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ConfirmDeleteDialog } from '@/features/crm/components/ConfirmDeleteDialog'
import { label } from '@/features/crm/format'
import { uniqueValues } from '@/features/crm/pages/_shared'
import { listData, useDepartmentsQuery, useOpportunitiesQuery, useRenameDivisionMutation } from '@/features/crm/queries'
import { logError } from '@/lib/errors'
import { ValueList } from './ValueList'

export function DivisionsTab() {
  const departmentsQuery = useDepartmentsQuery(-1)
  const opportunitiesQuery = useOpportunitiesQuery(-1)
  const departments = listData(departmentsQuery.data)
  const opportunities = listData(opportunitiesQuery.data)
  const renameDivisionMutation = useRenameDivisionMutation()
  const busy = renameDivisionMutation.isPending
  const [divisionFrom, setDivisionFrom] = useState('')
  const [divisionTo, setDivisionTo] = useState('')
  const [confirmingDivisionRename, setConfirmingDivisionRename] = useState(false)
  const divisionValues = useMemo(
    () => Array.from(new Set([
      ...uniqueValues(departments, (d) => d.division).map((o) => o.value),
      ...uniqueValues(opportunities, (o) => o.division).map((o) => o.value),
    ])).sort((a, b) => label(a).localeCompare(label(b))),
    [departments, opportunities],
  )
  const divisionOptions = useMemo<ComboOption[]>(
    () => divisionValues.map((value) => ({ value, label: label(value) })),
    [divisionValues],
  )
  const divisionDepartmentCount = departments.filter((d) => d.division === divisionFrom).length
  const divisionProgramCount = opportunities.filter((o) => o.division === divisionFrom).length

  async function replaceDivision() {
    const nextValue = divisionTo.trim()
    if (!divisionFrom || !nextValue || divisionFrom === nextValue) return
    try {
      const changed = await renameDivisionMutation.mutateAsync({ from: divisionFrom, to: nextValue })
      const total = changed.departments + changed.programs
      toast.success(`Renamed division on ${total.toLocaleString()} ${total === 1 ? 'record' : 'records'}`)
      setDivisionFrom('')
      setDivisionTo('')
    } catch (error) {
      toast.error('Could not rename division', { description: logError('DivisionsTab.replaceDivision', error) })
    } finally {
      setConfirmingDivisionRename(false)
    }
  }

  if (departmentsQuery.isError || opportunitiesQuery.isError) {
    return <ErrorState onRetry={() => {
      if (departmentsQuery.isError) void departmentsQuery.refetch()
      if (opportunitiesQuery.isError) void opportunitiesQuery.refetch()
    }} />
  }
  if (departmentsQuery.isPending || opportunitiesQuery.isPending) return <LoadingState />

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="rounded-[8px] border bg-card p-4 shadow-[var(--shadow-xs)]">
        <SectionHeader
          title="Rename Division"
          description="Update matching department and program records."
        />
        <div className="mt-4 grid gap-3">
          <div className="grid gap-1.5">
            <Label>Current division</Label>
            <Combobox
              options={divisionOptions}
              value={divisionFrom}
              onChange={setDivisionFrom}
              placeholder="Select division"
            />
          </div>
          <div className="grid gap-1.5">
            <Label>New division</Label>
            <Input value={divisionTo} onChange={(e) => setDivisionTo(e.target.value)} placeholder="Clean division name" />
          </div>
          <div className="grid gap-2 rounded-[8px] border bg-muted/25 p-3 text-[12.5px] text-muted-foreground">
            <div className="flex justify-between gap-2">
              <span>Departments</span>
              <Badge variant="outline">{divisionDepartmentCount.toLocaleString()}</Badge>
            </div>
            <div className="flex justify-between gap-2">
              <span>Programs</span>
              <Badge variant="outline">{divisionProgramCount.toLocaleString()}</Badge>
            </div>
          </div>
          <Button
            onClick={() => setConfirmingDivisionRename(true)}
            disabled={busy || !divisionFrom || !divisionTo.trim() || divisionFrom === divisionTo.trim()}
          >
            <Save className="size-4" />
            Rename Division
          </Button>
        </div>
      </section>

      <ConfirmDeleteDialog
        open={confirmingDivisionRename}
        title="Rename this division?"
        message={`"${divisionFrom}" will become "${divisionTo.trim()}" on ${(divisionDepartmentCount + divisionProgramCount).toLocaleString()} records — ${divisionDepartmentCount.toLocaleString()} departments and ${divisionProgramCount.toLocaleString()} programs.`}
        detail="All records change together, archived programs included. If anything fails, nothing is changed."
        confirmLabel="Rename division"
        pendingLabel="Renaming…"
        pending={busy}
        onConfirm={() => void replaceDivision()}
        onClose={() => setConfirmingDivisionRename(false)}
      />

      <section className="rounded-[8px] border bg-card p-4 shadow-[var(--shadow-xs)]">
        <SectionHeader title="Current Divisions" description="Distinct values from departments and programs." />
        <div className="mt-4">
          <ValueList title="Divisions" values={divisionValues} />
        </div>
      </section>
    </div>
  )
}
