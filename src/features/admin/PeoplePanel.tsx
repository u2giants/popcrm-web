import { useMemo, useState } from 'react'
import { ExternalLink, Users } from 'lucide-react'
import { SectionHeader } from '@/components/app/AppPage'
import { NameAvatar } from '@/components/app/NameAvatar'
import { StatusBadge } from '@/components/app/StatusBadge'
import { EmptyState, ErrorState, LoadingState } from '@/components/app/states'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/auth/auth'
import { formatDate } from '@/features/crm/format'
import { logError } from '@/lib/errors'
import { cn } from '@/lib/utils'
import type { AdminUser } from './api'
import { OTHER_APPS, ROLE_HELP, appLabel, personName, roleLabel } from './labels'
import { PopAdminEmbed } from './PopAdminEmbed'
import { useAdminUsersQuery } from './queries'

type Filter = 'all' | 'sales' | 'administrator' | 'no-crm' | 'inactive'

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Everyone' },
  { id: 'sales', label: 'Salespeople' },
  { id: 'administrator', label: 'Administrators' },
  { id: 'no-crm', label: 'No CRM access' },
  { id: 'inactive', label: 'Inactive' },
]

function matches(u: AdminUser, filter: Filter) {
  if (filter === 'inactive') return u.status !== 'active'
  if (u.status !== 'active' && filter !== 'all') return false
  if (filter === 'sales') return u.roles.includes('sales')
  if (filter === 'administrator') return u.roles.includes('administrator')
  if (filter === 'no-crm') return !u.crm_access
  return true
}

export function PeoplePanel() {
  const { realUser } = useAuth()
  const usersQuery = useAdminUsersQuery()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Filter>('all')

  const users = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (usersQuery.data ?? []).filter(
      (u) => matches(u, filter) && (!q || `${u.display_name ?? ''} ${u.email ?? ''}`.toLowerCase().includes(q)),
    )
  }, [usersQuery.data, search, filter])

  return (
    <section className="rounded-[12px] border bg-card p-5 shadow-[var(--shadow-xs)]">
      <SectionHeader
        title="People & permissions"
        description="Everyone who has signed in. Roles and app access are shared with PIM, DAM and PLM. New people appear here after their first Microsoft sign-in."
        actions={
          <Button asChild size="sm" variant="outline" className="h-8 gap-1.5">
            <a
              href="https://admin.designflow.app/users"
              target="_blank"
              rel="noopener noreferrer"
            >
              Manage users, roles &amp; app access in POP Admin Portal
              <ExternalLink className="size-3.5" />
            </a>
          </Button>
        }
      />
      <div className="mt-3 rounded-md border bg-muted/40 px-3 py-2 text-[12px] text-muted-foreground">
        User roles, app access, and account status are read-only here. Use the{' '}
        <a
          href="https://admin.designflow.app/users"
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-foreground underline underline-offset-2 hover:text-primary"
        >
          POP Admin Portal
        </a>{' '}
        to make changes.
      </div>
      <div className="mt-4">
        <PopAdminEmbed path="/users" params={{ app: 'popcrm' }} title="POP Users & Roles" minHeight={640} />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name or email…"
          className="h-8 w-56"
        />
        {FILTERS.map((f) => (
          <Button
            key={f.id}
            size="sm"
            variant={filter === f.id ? 'default' : 'outline'}
            className="h-8"
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </Button>
        ))}
      </div>

      {usersQuery.isLoading ? (
        <LoadingState className="mt-4" rows={6} />
      ) : usersQuery.isError ? (
        <ErrorState
          className="mt-4"
          description={logError('PeoplePanel.load', usersQuery.error)}
          onRetry={() => void usersQuery.refetch()}
        />
      ) : !users.length ? (
        <EmptyState className="mt-4" icon={<Users className="size-5" />} title="No one matches" />
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="border-b text-left text-[11px] text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Person</th>
                <th className="py-2 pr-3 font-medium">Roles</th>
                <th className="py-2 pr-3 font-medium">CRM access</th>
                <th className="py-2 pr-3 font-medium">Other apps</th>
                <th className="py-2 pr-3 font-medium">Departments</th>
                <th className="py-2 pr-3 font-medium">Last sign-in</th>
                <th className="py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const isSelf = u.id === realUser?.id
                const active = u.status === 'active'
                const otherApps = OTHER_APPS.filter((app) => u.apps.includes(app))
                return (
                  <tr key={u.id} className={cn('border-b align-top last:border-0', !active && 'opacity-60')}>
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2">
                        <NameAvatar name={personName(u)} size={26} />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-foreground">
                            {personName(u)}
                            {isSelf ? <span className="ml-1 text-muted-foreground">(you)</span> : null}
                          </div>
                          <div className="truncate text-[11px] text-muted-foreground">{u.email}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      {u.roles.length > 0 ? (
                        <div className="flex max-w-[340px] flex-wrap gap-1">
                          {u.roles.map((slug) => (
                            <span
                              key={slug}
                              title={ROLE_HELP[slug] ?? roleLabel(slug)}
                              className="rounded-full border border-primary/20 bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-foreground"
                            >
                              {roleLabel(slug)}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[11.5px] text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      <StatusBadge tone={u.crm_access ? 'success' : 'neutral'}>
                        {u.crm_access ? (u.apps.includes('crm') ? 'Yes' : 'Yes (as admin)') : 'No'}
                      </StatusBadge>
                    </td>
                    <td className="py-2.5 pr-3">
                      {otherApps.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {otherApps.map((app) => (
                            <span
                              key={app}
                              className="rounded-full border border-foreground/20 bg-muted px-2 py-0.5 text-[11px] text-foreground"
                            >
                              {appLabel(app)}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[11.5px] text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums text-muted-foreground">
                      {u.department_count || '—'}
                    </td>
                    <td className="py-2.5 pr-3 text-muted-foreground">
                      {u.last_sign_in_at ? formatDate(u.last_sign_in_at) : 'Never'}
                    </td>
                    <td className="py-2.5">
                      <StatusBadge tone={active ? 'success' : 'neutral'}>{active ? 'Active' : 'Inactive'}</StatusBadge>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
