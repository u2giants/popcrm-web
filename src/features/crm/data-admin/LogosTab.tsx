import { useCallback, useMemo, useState } from 'react'
import { Database, Image } from 'lucide-react'
import { SectionHeader } from '@/components/app/AppPage'
import { CustomerLogo } from '@/components/app/CustomerLogo'
import { DataTable, type Column } from '@/components/app/DataTable'
import { ErrorState } from '@/components/app/states'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { CustomerRelationLogo } from '@/features/crm/components/CustomerRelationLogo'
import { customerLabel } from '@/features/crm/format'
import { isSelectableCustomer } from '@/features/crm/customerStatus'
import { listData, useCustomerBrandsQuery, useCustomerPickerQuery } from '@/features/crm/queries'
import type { Retailer } from '@/lib/types'
import { LogoEditor } from './LogoEditor'

export function LogosTab() {
  const retailersQuery = useCustomerPickerQuery(-1)
  const brandsQuery = useCustomerBrandsQuery()
  const retailers = listData(retailersQuery.data)
  const brands = listData(brandsQuery.data)
  const [selectedLogoCustomerId, setSelectedLogoCustomerId] = useState('')
  const editLogoCustomer = useCallback((row: Retailer) => setSelectedLogoCustomerId(row.id), [])
  const brandById = useMemo(() => new Map(brands.map((b) => [b.id, b])), [brands])
  // The Logos tab manages customers that appear in pickers — same active/potential set.
  // The picker feed omits domain/logo_url by design, so brand marks come from
  // the unfiltered customer list merged in by id.
  const logoCustomers = useMemo(
    () =>
      retailers
        .filter((r) => isSelectableCustomer(r.status))
        .map((r) => {
          const brand = brandById.get(r.id)
          return brand ? { ...r, domain: brand.domain, logo_url: brand.logo_url } : r
        }),
    [retailers, brandById],
  )
  const selectedLogoCustomer = logoCustomers.find((r) => r.id === selectedLogoCustomerId)

  const logoColumns = useMemo<Column<Retailer>[]>(() => [
    {
      key: 'name',
      header: 'Customer',
      sortValue: (r) => customerLabel(r).toLowerCase(),
      filterValue: (r) => customerLabel(r),
      cell: (r) => <CustomerRelationLogo value={r} size={24} variant="token-name" />,
    },
    {
      key: 'domain',
      header: 'Domain',
      sortValue: (r) => r.domain ?? '',
      filterValue: (r) => r.domain ?? '',
      cell: (r) => r.domain ? <span className="font-mono text-[11.5px]">{r.domain}</span> : <span className="text-muted-foreground">—</span>,
    },
    {
      key: 'token',
      header: 'Token logo.dev',
      filterValue: (r) => (r.domain ? 'Has domain' : 'No domain'),
      cell: (r) => <CustomerLogo name={r.name} domain={r.domain} size={28} />,
    },
    {
      key: 'full-logo',
      header: 'Stored full logo',
      minWidth: 150,
      filterValue: (r) => (r.logo_url ? 'Has stored full logo' : 'No stored full logo'),
      cell: (r) =>
        r.logo_url ? (
          <span className="flex h-9 w-[136px] items-center">
            <CustomerLogo name={r.name} domain={r.domain} logoUrl={r.logo_url} variant="full" width={128} height={32} />
          </span>
        ) : (
          <span className="text-muted-foreground">No stored full logo</span>
        ),
    },
    {
      key: 'source',
      header: 'Source',
      hideBelow: 'lg',
      sortValue: (r) => (r.logo_url ? 'Stored full logo' : r.domain ? 'Logo.dev token only' : 'Initials fallback'),
      filterValue: (r) => (r.logo_url ? 'Stored full logo' : r.domain ? 'Logo.dev token only' : 'Initials fallback'),
      cell: (r) => (
        <Badge variant={r.logo_url ? 'secondary' : 'outline'}>
          {r.logo_url ? 'Stored full logo' : r.domain ? 'Logo.dev token only' : 'Initials fallback'}
        </Badge>
      ),
    },
    {
      key: 'edit',
      header: '',
      cell: (r) => (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={(event) => {
            event.stopPropagation()
            editLogoCustomer(r)
          }}
        >
          <Image className="size-4" />
          Edit
        </Button>
      ),
    },
  ], [editLogoCustomer])

  if (retailersQuery.isError || brandsQuery.isError) {
    return <ErrorState onRetry={() => {
      if (retailersQuery.isError) void retailersQuery.refetch()
      if (brandsQuery.isError) void brandsQuery.refetch()
    }} />
  }

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
      <section className="min-w-0 rounded-[8px] border bg-card shadow-[var(--shadow-xs)]">
        <div className="border-b p-4">
          <SectionHeader
            title="Customer Logos"
            description={`${logoCustomers.length.toLocaleString()} active/potential customer logo records`}
          />
        </div>
        <DataTable
          rows={logoCustomers}
          columns={logoColumns}
          getRowId={(r) => r.id}
          onRowClick={editLogoCustomer}
          loading={retailersQuery.isPending || brandsQuery.isPending}
          pageSize={50}
          emptyIcon={<Database className="size-5" />}
          emptyTitle="No customers found"
          emptyDescription="Add customer domains or upload logos here once customers are available."
          initialSort={{ key: 'name', dir: 'asc' }}
        />
      </section>

      <LogoEditor
        key={selectedLogoCustomer?.id}
        customer={selectedLogoCustomer}
        onClose={() => setSelectedLogoCustomerId('')}
      />
    </div>
  )
}
