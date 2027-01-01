import { useMemo, useState } from 'react'
import { Plus, Route } from 'lucide-react'
import { AppPage, ListBar } from '@/components/app/AppPage'
import { DataTable, type Column } from '@/components/app/DataTable'
import { Button } from '@/components/ui/button'
import { ErrorState } from '@/components/app/states'
import { CreateProgramDialog } from '@/features/crm/components/CreateProgramDialog'
import { CustomerRelationLogo } from '@/features/crm/components/CustomerRelationLogo'
import { RelationLabel } from '@/features/crm/components/RelationLabel'
import { useRecordSelection } from '@/features/crm/useRecordSelection'
import { RecordLinkNotice } from '@/features/crm/components/RecordLinkNotice'
import { crmFamilies } from '@/features/crm/queryKeys'
import { OpportunityModal } from '@/features/crm/components/OpportunityModal'
import { StageBadge } from '@/features/crm/components/CrmStatusBadge'
import { useCanEditDepartmentsAndPrograms } from '@/features/crm/customerEditRights'
import { formatDate, label, relatedName, textOf } from '@/features/crm/format'
import { listData, useCustomerPickerQuery, useOpportunitiesQuery,
  useCustomerDisplayName,
} from '@/features/crm/queries'
import { buildCustomerById } from '@/features/crm/customerOptions'
import type { CrmOpportunity } from '@/lib/types'

function fmtAmount(val: string | number | null | undefined): string | null {
  if (val == null || val === '') return null
  const n = typeof val === 'string' ? parseFloat(val.replace(/[^0-9.-]/g, '')) : Number(val)
  if (!isFinite(n)) return null
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`
  if (n >= 1_000) return `$${(n / 1_000).toFixed(0)}k`
  return `$${n.toFixed(0)}`
}

export function ProgramsPage() {
  const customerName = useCustomerDisplayName()
  const opportunitiesQuery = useOpportunitiesQuery(-1)
  const customersQuery = useCustomerPickerQuery(-1)
  const canEdit = useCanEditDepartmentsAndPrograms()
  const [creating, setCreating] = useState(false)
  const opportunities = listData(opportunitiesQuery.data)
  const customers = listData(customersQuery.data)
  const [query, setQuery] = useState('')
  const [selected, select, link] = useRecordSelection<CrmOpportunity>('opportunity', opportunities, {
    list: opportunitiesQuery,
    family: crmFamilies.opportunities,
  })
  const customerById = useMemo(() => buildCustomerById(customers), [customers])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return opportunities.filter(
      (o) =>
        !q ||
        textOf(
          o.name,
          o.program_type,
          o.division,
          o.production_po_number,
          o.sales_order_number,
          customerName(o.retailer),
          relatedName(o.department),
        ).includes(q),
    )
  }, [opportunities, query, customerName])

  const columns: Column<CrmOpportunity>[] = [
    {
      key: 'name',
      header: 'Program',
      opensDetail: true,
      sortValue: (o) => o.name?.toLowerCase() ?? '',
      filterValue: (o) => o.name,
      className: 'w-full max-w-0',
      cell: (o) => (
        <div className="min-w-0">
          <div className="truncate font-[500] text-foreground">{o.name || 'Untitled program'}</div>
          {o.program_type ? (
            <div className="truncate text-[11px] text-muted-foreground">{label(o.program_type)}</div>
          ) : null}
        </div>
      ),
    },
    {
      key: 'retailer',
      header: 'Customer',
      sortValue: (o) => customerName(o.retailer),
      filterValue: (o) => customerName(o.retailer),
      cell: (o) => <CustomerRelationLogo value={o.retailer} customerById={customerById} size={24} variant="token-name" />,
    },
    {
      key: 'department',
      header: 'Department',
      hideBelow: 'lg',
      sortValue: (o) => relatedName(o.department),
      filterValue: (o) => relatedName(o.department),
      cell: (o) => <RelationLabel value={o.department} />,
    },
    {
      key: 'stage',
      header: 'Stage',
      sortValue: (o) => o.stage ?? '',
      filterValue: (o) => label(o.stage),
      cell: (o) => <StageBadge stage={o.stage} />,
    },
    {
      key: 'amount',
      header: 'Est. value',
      hideBelow: 'lg',
      sortValue: (o) => {
        const n = typeof o.amount === 'string' ? parseFloat(o.amount.replace(/[^0-9.-]/g, '')) : Number(o.amount ?? 0)
        return isFinite(n) ? n : 0
      },
      filterValue: (o) => fmtAmount(o.amount) ?? '',
      className: 'text-right tabular-nums font-[650]',
      cell: (o) => fmtAmount(o.amount) ?? '—',
    },
    {
      key: 'close_date',
      header: 'Close',
      hideBelow: 'xl',
      sortValue: (o) => o.close_date ?? '',
      filterValue: (o) => o.close_date,
      className: 'text-muted-foreground',
      cell: (o) => formatDate(o.close_date),
    },
  ]

  return (
    <AppPage
      listBar={
        <ListBar
          title="Programs"
          subtitle="Customer programs"
          count={filtered.length}
          search={query}
          onSearch={setQuery}
          searchPlaceholder="Search name, customer, PO, SO…"
          actions={canEdit ? (
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus className="size-[13px]" /> New program
            </Button>
          ) : null}
        />
      }
    >
      <RecordLinkNotice link={link} />
      {opportunitiesQuery.isError ? (
        <ErrorState onRetry={() => void opportunitiesQuery.refetch()} />
      ) : (
        <DataTable
          resetKey={query}
          rows={filtered}
          columns={columns}
          getRowId={(o) => o.id}
          onRowClick={(o) => select(o)}
          loading={opportunitiesQuery.isPending}
          emptyIcon={<Route className="size-5" />}
          emptyTitle="No programs match"
          emptyDescription="Adjust your search or column filters."
          initialSort={{ key: 'stage', dir: 'asc' }}
        />
      )}
      <OpportunityModal row={selected} onClose={() => select(null)} />
      <CreateProgramDialog open={creating} onClose={() => setCreating(false)} />
    </AppPage>
  )
}
