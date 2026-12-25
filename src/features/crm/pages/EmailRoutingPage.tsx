import { useCallback, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { MailWarning } from 'lucide-react'
import { AppPage, ListBar, SectionHeader } from '@/components/app/AppPage'
import { DataTable, type Column, type EditOption, type CellEditContext } from '@/components/app/DataTable'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { ErrorState } from '@/components/app/states'
import { StatusBadge } from '@/components/app/StatusBadge'
import { CrmStatusBadge } from '@/features/crm/components/CrmStatusBadge'
import { CustomerRelationLogo } from '@/features/crm/components/CustomerRelationLogo'
import { RelationLabel } from '@/features/crm/components/RelationLabel'
import { useRecordSelection } from '@/features/crm/useRecordSelection'
import { EmailDrawer } from '@/features/crm/components/EmailDrawer'
import { DomainRoutingPanel, useUnroutedCustomerDomains } from '@/features/crm/components/DomainRoutingPanel'
import { ROUTING_STATUSES, WORKER_CADENCE } from '@/features/crm/constants'
import { formatDateTime, idOf, label, relatedName, textOf } from '@/features/crm/format'
import { healthLabel, healthTone } from '@/features/crm/health'
import { customerEditOptions, withCurrentCustomer, buildRetailerById, domainOfAddress } from '@/features/crm/pages/_shared'
import { useAuth } from '@/auth/auth'
import { Button } from '@/components/ui/button'
import { fetchSenderDepartmentBacklog, type EmailStage } from '@/features/crm/api'
import {
  listData,
  useDepartmentsQuery,
  useEmailStageCountsQuery,
  useEmailStagePageQuery,
  useFirefliesHealth,
  useCustomerPickerQuery,
  useOpportunitiesQuery,
  useUpdateEmailMutation,
  useCustomerDisplayName,
  useRetailersQuery,
} from '@/features/crm/queries'
import { logError } from '@/lib/errors'
import type { CrmEmailMessage } from '@/lib/types'
import { customerOwnsDomain } from '../../../../shared/crm-rules/domains.mjs'

// Every message is routed in three levels: company -> department -> program.
// A message's stage is the first level it is still missing.
// Counts and pages come from the server over every message.
type Stage = EmailStage
type Segment = Stage | 'all' | 'domains'
const PAGE_SIZE = 250

const STAGES: { id: Stage; label: string; hint: string; empty: string }[] = [
  { id: 'needs_company', label: 'Needs company', hint: 'Step 2 — pick the customer', empty: 'Every message has a company.' },
  { id: 'needs_department', label: 'Needs department', hint: 'Step 3 — pick the department', empty: 'Every message with a company has a department.' },
  { id: 'needs_program', label: 'Needs program', hint: 'Step 4 — pick the program', empty: 'Every message with a department has a program.' },
  { id: 'routed', label: 'Fully routed', hint: 'Company, department and program set', empty: 'No fully routed messages yet.' },
  { id: 'skipped', label: 'Skipped', hint: 'Not customer business — no customer domain on it', empty: 'No skipped messages.' },
]

// Status that matches what has been assigned, so the backend label never
// contradicts the routing levels shown on screen.
function statusFor(company: string | null, department: string | null, program: string | null) {
  if (program) return 'ROUTED'
  if (department) return 'COMPANY_DEPT'
  if (company) return 'COMPANY_ONLY'
  return 'UNROUTED'
}

const METHOD_LABEL: Record<string, string> = {
  DETERMINISTIC: 'Rule match',
  AI: 'AI classify',
  MANUAL: 'Manual',
}

function MethodChip({ method }: { method: string | null | undefined }) {
  if (!method) return <span className="text-muted-foreground">—</span>
  return (
    <span className="inline-flex items-center rounded-full border px-[8px] py-[2px] text-[11px] font-[550] text-muted-foreground">
      {METHOD_LABEL[method] ?? label(method)}
    </span>
  )
}

export function EmailRoutingPage() {
  const customerName = useCustomerDisplayName()
  const [segment, setSegment] = useState<Segment>('domains')
  const [page, setPage] = useState(0)
  const emailsQuery = useEmailStagePageQuery(segment === 'domains' ? 'needs_company' : segment, PAGE_SIZE, page * PAGE_SIZE)
  const countsQuery = useEmailStageCountsQuery()
  const retailersQuery = useCustomerPickerQuery(-1)
  const departmentsQuery = useDepartmentsQuery(-1)
  const opportunitiesQuery = useOpportunitiesQuery(-1)
  const fireflies = useFirefliesHealth()
  const unroutedDomains = useUnroutedCustomerDomains()
  const updateEmailMutation = useUpdateEmailMutation()
  const emails = listData(emailsQuery.data)
  const retailers = listData(retailersQuery.data)
  const departments = listData(departmentsQuery.data)
  const opportunities = listData(opportunitiesQuery.data)
  const firefliesStatus = healthLabel(fireflies)
  const loading = emailsQuery.isPending || retailersQuery.isPending || departmentsQuery.isPending || opportunitiesQuery.isPending
  const error = emailsQuery.isError
  const { user } = useAuth()
  const roleText = `${user?.role?.name ?? ''} ${user?.role?.id ?? ''}`.toLowerCase()
  const canSeeAll = /admin/.test(roleText)
  const [query, setQuery] = useState('')
  // Customer mail first: rows whose sender is not on a customer domain (staff,
  // personal accounts) stay hidden until the reader asks for them. The counts
  // above always include them either way.
  const [showOtherSenders, setShowOtherSenders] = useState(false)
  const routingCustomers = listData(useRetailersQuery(-1).data)
  // The loaded senders' domains that belong to a customer, by the same rule the
  // email worker files mail with (subdomains included). Worked out once per
  // distinct domain, not on every keystroke in the search box.
  const customerSenderDomains = useMemo(
    () => new Set(
      [...new Set(emails.map((e) => domainOfAddress(e.sender)))]
        .filter((domain) => routingCustomers.some((c) => customerOwnsDomain(c, domain))),
    ),
    [emails, routingCustomers],
  )
  const [selected, select] = useRecordSelection<CrmEmailMessage>('message', emails)
  const retailerById = useMemo(
    () => buildRetailerById(retailers, emails.map((e) => (typeof e.retailer === 'object' ? e.retailer : null))),
    [retailers, emails],
  )
  const departmentById = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments])
  const opportunityById = useMemo(() => new Map(opportunities.map((o) => [o.id, o])), [opportunities])
  const customerOptions = useMemo<EditOption[]>(
    () => customerEditOptions(retailers),
    [retailers],
  )
  // Each level only offers choices that belong to the level above it.
  // useCallback so the memoised `columns` below keeps a stable dependency.
  const departmentOptionsFor = useCallback(
    (e: CrmEmailMessage): EditOption[] => {
      const company = idOf(e.retailer)
      const pool = company ? departments.filter((d) => idOf(d.retailer) === company) : []
      return [{ value: '', label: company ? 'Unassigned' : 'Pick a company first' }, ...pool.map((d) => ({ value: d.id, label: d.name }))]
    },
    [departments],
  )
  const programOptionsFor = useCallback(
    (e: CrmEmailMessage): EditOption[] => {
      const dept = idOf(e.department)
      const pool = dept ? opportunities.filter((o) => idOf(o.department) === dept) : []
      return [
        { value: '', label: dept ? 'Unassigned' : 'Pick a department first' },
        ...pool.map((o) => ({ value: o.id, label: o.name || 'Untitled program' })),
      ]
    },
    [opportunities],
  )
  const statusOptions = useMemo<EditOption[]>(
    () => ROUTING_STATUSES.map((v) => ({ value: v, label: label(v) })),
    [],
  )

  async function editCell(row: CrmEmailMessage, key: string, value: string, edit?: CellEditContext) {
    const v = value || null
    let values: Partial<CrmEmailMessage>
    if (key === 'retailer' || key === 'department' || key === 'opportunity') {
      // Changing a level clears the levels below it (they belonged to the old choice).
      let company = idOf(row.retailer) || null
      let dept = idOf(row.department) || null
      let program = idOf(row.opportunity) || null
      if (key === 'retailer') { company = v; dept = null; program = null }
      if (key === 'department') { dept = v; program = null }
      if (key === 'opportunity') program = v
      values = {
        retailer: company ? retailerById.get(company) ?? company : null,
        department: dept ? departmentById.get(dept) ?? dept : null,
        opportunity: program ? opportunityById.get(program) ?? program : null,
        routing_status: statusFor(company, dept, program),
        routing_method: 'MANUAL',
      } as Partial<CrmEmailMessage>
    } else {
      values = { [key]: v } as Partial<CrmEmailMessage>
    }
    try {
      await updateEmailMutation.mutateAsync({ id: row.id, values })
      // One person's mail for one customer belongs to one department: a manual
      // assignment carries over to that sender's whole unassigned history for
      // the customer — across every server page, not just the rows loaded here
      // — so they move to Needs program without being set one by one. A bulk
      // edit already covers exactly the rows the user picked, so it never sweeps.
      if (key === 'department' && v && !edit?.bulk) {
        const company = idOf(row.retailer)
        const sender = row.sender ?? ''
        if (company && sender) {
          let targets: string[] = []
          try {
            targets = (await fetchSenderDepartmentBacklog(company, sender)).filter((id) => id !== row.id)
          } catch (searchError) {
            toast.error('Could not find this sender’s other messages', {
              description: logError('EmailRoutingPage.editCell.backlog', searchError),
            })
          }
          if (targets.length) {
            const loadingId =
              targets.length > 50 ? toast.loading(`Routing ${targets.length} messages from this sender…`) : undefined
            let failed = 0
            for (let i = 0; i < targets.length; i += 25) {
              const results = await Promise.allSettled(
                targets.slice(i, i + 25).map((id) => updateEmailMutation.mutateAsync({ id, values })),
              )
              failed += results.filter((r) => r.status === 'rejected').length
            }
            const done = targets.length - failed
            if (done > 0) {
              toast.success(`Routed ${done} more ${done === 1 ? 'message' : 'messages'} from this sender`, {
                id: loadingId,
                description: 'Moved on to Needs program, across every page.',
              })
            }
            if (failed > 0) {
              toast.error(`${failed} ${failed === 1 ? 'message' : 'messages'} could not be routed`, {
                description: 'Set the department again or assign them individually.',
              })
            }
          }
        }
      }
    } catch (error) {
      // A bulk edit reports failures once, as a summary, so let the table count them.
      if (edit?.bulk) throw error
      toast.error('Could not save change', { description: logError('EmailRoutingPage.editCell', error) })
    }
  }

  const stageCounts = countsQuery.data ?? null
  const stageTotal = stageCounts && segment !== 'domains' ? stageCounts[segment] : null
  const pageCount = stageTotal ? Math.max(1, Math.ceil(stageTotal / PAGE_SIZE)) : 1
  // Routing the last row of a page shrinks the stage: clamp the page back so
  // the query offset never points past the end, which would strand the reader
  // on an empty page with the pager already gone (issue #47).
  useEffect(() => {
    setPage((p) => Math.min(p, pageCount - 1))
  }, [pageCount])

  const searched = useMemo(() => {
    const q = query.trim().toLowerCase()
    return emails.filter((e) => {
      if (
        q &&
        !textOf(
          e.subject,
          e.sender,
          e.recipients,
          customerName(e.retailer),
          relatedName(e.department),
          relatedName(e.opportunity),
        ).includes(q)
      ) return false
      return true
    })
  }, [emails, query, customerName])
  // Only filter once the customers are actually loaded; an empty list
  // would otherwise hide the whole table for a beat (or for good on a failed load).
  const domainsLoaded = routingCustomers.length > 0
  const filtered = useMemo(
    () =>
      showOtherSenders || !domainsLoaded
        ? searched
        : searched.filter((e) => customerSenderDomains.has(domainOfAddress(e.sender))),
    [searched, showOtherSenders, domainsLoaded, customerSenderDomains],
  )
  const hiddenBySender = searched.length - filtered.length

  // Memoised so DataTable's column-keyed memos (filter, sort, distinct values)
  // survive every keystroke in the search box (issue #46).
  const columns: Column<CrmEmailMessage>[] = useMemo(
    () => [
      {
        key: 'received_at',
        header: 'Date',
        opensDetail: true,
        hideBelow: 'md',
        sortValue: (e) => e.received_at ?? '',
        className: 'text-muted-foreground',
        cell: (e) => formatDateTime(e.received_at),
      },
      {
        key: 'subject',
        header: 'Subject',
        opensDetail: true,
        sortValue: (e) => e.subject?.toLowerCase() ?? '',
        filterValue: (e) => e.subject,
        className: 'w-full max-w-0',
        cell: (e) => (
          <div className="min-w-0">
            <div className="truncate font-medium text-foreground">{e.subject || '(no subject)'}</div>
            <div className="truncate text-xs text-muted-foreground">{e.sender}</div>
          </div>
        ),
      },
      {
        key: 'retailer',
        header: 'Customer',
        hideBelow: 'lg',
        sortValue: (e) => customerName(e.retailer),
        filterValue: (e) => customerName(e.retailer),
        editOptions: (e) => withCurrentCustomer(customerOptions, idOf(e.retailer), retailerById),
        editValue: (e) => idOf(e.retailer),
        cell: (e) => <CustomerRelationLogo value={e.retailer} customerById={retailerById} size={24} variant="token-name" />,
      },
      {
        key: 'department',
        header: 'Department',
        hideBelow: 'lg',
        sortValue: (e) => relatedName(e.department),
        filterValue: (e) => relatedName(e.department),
        editOptions: departmentOptionsFor,
        editValue: (e) => idOf(e.department),
        cell: (e) => <RelationLabel value={e.department} />,
      },
      {
        key: 'opportunity',
        header: 'Program',
        hideBelow: 'xl',
        sortValue: (e) => relatedName(e.opportunity),
        filterValue: (e) => relatedName(e.opportunity),
        editOptions: programOptionsFor,
        editValue: (e) => idOf(e.opportunity),
        cell: (e) => <RelationLabel value={e.opportunity} />,
      },
      {
        key: 'routing_method',
        header: 'Method',
        opensDetail: true,
        hideBelow: 'lg',
        sortValue: (e) => e.routing_method ?? '',
        filterValue: (e) => e.routing_method,
        filterLabel: (v) => METHOD_LABEL[v] ?? label(v),
        cell: (e) => <MethodChip method={e.routing_method} />,
      },
      {
        key: 'routing_status',
        header: 'Status',
        sortValue: (e) => e.routing_status ?? '',
        filterValue: (e) => e.routing_status,
        filterLabel: (v) => label(v),
        editOptions: statusOptions,
        editValue: (e) => e.routing_status,
        cell: (e) => <CrmStatusBadge kind="routing" status={e.routing_status} />,
      },
    ],
    [customerName, customerOptions, retailerById, departmentOptionsFor, programOptionsFor, statusOptions],
  )

  const segments: { id: Segment; label: string; count: number }[] = [
    ...STAGES.map((s) => ({ id: s.id as Segment, label: s.label, count: stageCounts?.[s.id] ?? 0 })),
    ...(canSeeAll ? [{ id: 'all' as const, label: 'All', count: stageCounts?.all ?? 0 }] : []),
  ]
  const domainCount = unroutedDomains.length
  const activeStage = STAGES.find((s) => s.id === segment)
  const windowNote = stageCounts ? `${stageCounts.all.toLocaleString()} Outlook-ingested messages` : 'Outlook-ingested messages'
  const firstRow = page * PAGE_SIZE + 1
  const lastRow = page * PAGE_SIZE + emails.length

  return (
    <AppPage
      listBar={
        <ListBar
          title="Email Routing"
          subtitle={windowNote}
          count={segment === 'domains' ? domainCount : query ? searched.length : stageTotal ?? filtered.length}
          search={query}
          onSearch={setQuery}
          searchPlaceholder={segment === 'domains' ? 'Search domain, sender…' : 'Search this page…'}
          actions={
            <StatusBadge tone={healthTone(fireflies)} dot={false}>
              {firefliesStatus === 'Checking' ? 'Checking…' : firefliesStatus}
            </StatusBadge>
          }
          segments={
            <Tabs value={segment} onValueChange={(v) => { setSegment(v as Segment); setPage(0) }}>
              <TabsList>
                <TabsTrigger value="domains" className="gap-1.5" title="Step 1 — tie each customer domain to its customer">
                  <span className="text-muted-foreground">1.</span>
                  Domains
                  <span className="rounded-full bg-muted-foreground/15 px-1.5 text-[11px] tabular-nums">
                    {domainCount.toLocaleString()}
                  </span>
                </TabsTrigger>
                {segments.map((s, i) => (
                  <TabsTrigger key={s.id} value={s.id} className="gap-1.5" title={STAGES.find((x) => x.id === s.id)?.hint}>
                    {i < 3 ? <span className="text-muted-foreground">{i + 2}.</span> : null}
                    {s.label}
                    <span className="rounded-full bg-muted-foreground/15 px-1.5 text-[11px] tabular-nums">
                      {s.count.toLocaleString()}
                    </span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          }
        />
      }
    >
      {segment === 'domains' ? (
        <DomainRoutingPanel query={query} />
      ) : error ? (
        <ErrorState onRetry={() => void emailsQuery.refetch()} />
      ) : (
        <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
          <div className="min-w-0 space-y-2">
          {activeStage ? (
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">{activeStage.hint}.</span>{' '}
              Only email with a customer domain on it lands here; the rest is skipped as not customer-related. It is routed in three steps: company → department → program. Set the missing level in its column and the message moves to the next step.
            </p>
          ) : null}
          {(hiddenBySender > 0 || showOtherSenders) && (
            <div className="flex items-center justify-between gap-2 rounded-[10px] border bg-card px-3 py-2 text-xs text-muted-foreground">
              <span>
                {showOtherSenders
                  ? 'Showing every sender on this page, including non-customer domains.'
                  : `${hiddenBySender.toLocaleString()} ${hiddenBySender === 1 ? 'message' : 'messages'} from non-customer senders hidden on this page.`}
              </span>
              <Button variant="outline" size="sm" onClick={() => setShowOtherSenders((v) => !v)}>
                {showOtherSenders ? 'Hide non-customer senders' : 'Show non-customer senders'}
              </Button>
            </div>
          )}
          <DataTable
            rows={filtered}
            columns={columns}
            getRowId={(e) => e.id}
            onRowClick={(e) => select(e)}
            onCellEdit={editCell}
            selectable
            loading={loading}
            emptyIcon={<MailWarning className="size-5" />}
            emptyTitle={query ? 'No messages match your search' : 'Nothing here'}
            emptyDescription={query ? 'Adjust your search.' : activeStage?.empty ?? 'No messages yet.'}
            initialSort={{ key: 'received_at', dir: 'desc' }}
            pageSize={PAGE_SIZE}
            externalPagination
          />
          {stageTotal && stageTotal > PAGE_SIZE ? (
            <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground">
              <span className="tabular-nums">
                {firstRow.toLocaleString()}–{lastRow.toLocaleString()} of {stageTotal.toLocaleString()}
              </span>
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
                Previous
              </Button>
              <span className="tabular-nums">{page + 1} / {pageCount.toLocaleString()}</span>
              <Button variant="outline" size="sm" disabled={page + 1 >= pageCount} onClick={() => setPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          ) : null}
          </div>
          <RoutingSidebar />
        </div>
      )}

      <EmailDrawer row={selected} onClose={() => select(null)} />
    </AppPage>
  )

  function RoutingSidebar() {
    return (
      <aside className="space-y-4">
        <section className="rounded-[12px] border bg-card p-4 shadow-[var(--shadow-xs)]">
          <SectionHeader title="Worker cadence" description="Backend automation schedule" />
          <dl className="mt-3 space-y-2 text-sm">
            {WORKER_CADENCE.map((w) => (
              <div key={w.label} className="flex items-center justify-between gap-2">
                <dt className="text-muted-foreground">{w.label}</dt>
                <dd>
                  <Badge variant="outline">{w.cadence}</Badge>
                </dd>
              </div>
            ))}
            <div className="flex items-center justify-between gap-2 border-t pt-2">
              <dt className="text-muted-foreground">Fireflies webhook</dt>
              <dd>
                <StatusBadge tone={healthTone(fireflies)}>
                  {firefliesStatus === 'Checking' ? 'Checking…' : firefliesStatus}
                </StatusBadge>
              </dd>
            </div>
          </dl>
        </section>
      </aside>
    )
  }
}
