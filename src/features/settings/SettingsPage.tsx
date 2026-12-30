import { Bot, Activity, ExternalLink, Plug } from 'lucide-react'
import { AppPage, ListBar, SectionHeader } from '@/components/app/AppPage'
import { StatusBadge } from '@/components/app/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/app/states'
import { AI_MODEL_FIELDS, WORKER_CADENCE } from '@/features/crm/constants'
import { label } from '@/features/crm/format'
import { listData, useAiConfigsQuery, useFirefliesHealth, useIgnoreRulesQuery } from '@/features/crm/queries'
import { healthLabel, healthTone } from '@/features/crm/health'
import { SUPABASE_URL } from '@/lib/supabase'
import { IgnoreRulesPanel } from '@/features/crm/components/IgnoreRulesPanel'
import { useSearchParams } from 'react-router-dom'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/auth/auth'
import { useIsEffectiveAdmin } from '@/auth/adminAccess'
import { PeoplePanel } from '@/features/admin/PeoplePanel'
import { PopAdminEmbed } from '@/features/admin/PopAdminEmbed'
import { AssignmentsPanel } from '@/features/admin/AssignmentsPanel'
import { AccessHistoryPanel } from '@/features/admin/AccessHistoryPanel'

const ADMIN_TABS = ['people', 'ai-settings', 'assignments', 'history'] as const
const KNOWN_TABS = ['general', ...ADMIN_TABS] as const

export function SettingsPage() {
  const { isAdmin } = useAuth()
  const [params, setParams] = useSearchParams()
  const requested = params.get('tab') ?? 'general'
  // Only known tabs render, and admin tabs additionally require the admin
  // role; any other ?tab= value falls back to General instead of a blank
  // page (#58).
  const tab = (KNOWN_TABS as readonly string[]).includes(requested) && (requested === 'general' || isAdmin)
    ? requested
    : 'general'

  return (
    <AppPage
      listBar={
        <ListBar
          title="Settings"
          subtitle={isAdmin ? 'People, permissions, assignments, email rules and integrations' : 'AI models, automation health and integrations'}
        />
      }
    >
      <Tabs value={tab} onValueChange={(v) => setParams(v === 'general' ? {} : { tab: v }, { replace: true })}>
        <div className="mx-auto mb-4 max-w-6xl">
          <TabsList>
            <TabsTrigger value="general">General</TabsTrigger>
            {isAdmin ? (
              <>
                <TabsTrigger value="people">People & permissions</TabsTrigger>
                <TabsTrigger value="ai-settings">AI Settings</TabsTrigger>
                <TabsTrigger value="assignments">Salesperson assignments</TabsTrigger>
                <TabsTrigger value="history">Access history</TabsTrigger>
              </>
            ) : null}
          </TabsList>
        </div>
        <TabsContent value="general">
          <GeneralSettings />
        </TabsContent>
        {isAdmin ? (
          <>
            <TabsContent value="people" className="mx-auto max-w-6xl">
              <PeoplePanel />
            </TabsContent>
            <TabsContent value="ai-settings" className="mx-auto max-w-6xl">
              <PopAdminEmbed
                path="/ai-settings"
                params={{ app: 'popcrm' }}
                title="PopCRM AI Settings"
              />
            </TabsContent>
            <TabsContent value="assignments" className="mx-auto max-w-6xl">
              <AssignmentsPanel />
            </TabsContent>
            <TabsContent value="history" className="mx-auto max-w-6xl">
              <AccessHistoryPanel />
            </TabsContent>
          </>
        ) : null}
      </Tabs>
    </AppPage>
  )
}

const POP_ADMIN_AI_URL = 'https://admin.designflow.app/ai-settings?app=popcrm'

function GeneralSettings() {
  // The not-customer rules and the POP Admin link are for administrators, decided
  // on the effective user so "view as" matches what that person sees.
  const isEffectiveAdmin = useIsEffectiveAdmin()
  const aiConfigsQuery = useAiConfigsQuery()
  const ignoreRulesQuery = useIgnoreRulesQuery()
  const fireflies = useFirefliesHealth()
  const aiConfigs = listData(aiConfigsQuery.data)
  const ignoreRules = listData(ignoreRulesQuery.data)
  const firefliesStatus = healthLabel(fireflies)

  const endpoints = [
    { label: 'Supabase API', url: SUPABASE_URL ?? '—' },
    { label: 'Fireflies webhook', url: 'https://crm-fireflies.designflow.app' },
    { label: 'Production', url: 'https://crm.designflow.app' },
  ]

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {isEffectiveAdmin ? <IgnoreRulesPanel /> : null}

      {/* AI model config */}
      <section className="rounded-[12px] border bg-card p-5 shadow-[var(--shadow-xs)]">
        <SectionHeader
          title="AI model configuration"
          description="Models and provider API keys for routing, transcript splitting and summaries are managed centrally in POP Admin Portal."
          actions={
            isEffectiveAdmin ? (
              <Button asChild size="sm" variant="outline" className="h-8 gap-1.5">
                <a href={POP_ADMIN_AI_URL} target="_blank" rel="noopener noreferrer">
                  Manage AI Settings in POP Admin Portal
                  <ExternalLink className="size-3.5" />
                </a>
              </Button>
            ) : undefined
          }
        />
        {aiConfigsQuery.isPending ? null : aiConfigsQuery.isError ? (
          // A failed load must not read as "no configuration exists" (#58).
          <EmptyState
            className="mt-4"
            icon={<Bot className="size-5" />}
            title="Could not load AI model config"
            description="The configuration could not be loaded. Check your connection and try again."
            action={
              <Button variant="outline" size="sm" onClick={() => void aiConfigsQuery.refetch()}>
                Retry
              </Button>
            }
          />
        ) : aiConfigs.length ? (
          <div className="mt-4 space-y-4">
            {aiConfigs.map((config) => (
              <div key={config.id}>
                <div className="mb-3 flex items-center gap-[7px] text-[12.5px] font-[600] text-foreground">
                  <Bot className="size-4 text-muted-foreground" />
                  {config.name || 'AI routing config'}
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  {AI_MODEL_FIELDS.map((field) => (
                    <div key={field} className="flex items-center justify-between gap-2 rounded-[8px] border px-3 py-2 text-[12px]">
                      <span className="text-muted-foreground">{label(field)}</span>
                      <Badge variant="outline">{config[field] ? label(config[field]) : 'Unset'}</Badge>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            className="mt-4"
            icon={<Bot className="size-5" />}
            title="No AI model config"
            description="No crm_ai_model_config rows were found."
          />
        )}
      </section>

      {/* Worker / system health */}
      <section className="rounded-[12px] border bg-card p-5 shadow-[var(--shadow-xs)]">
        <SectionHeader title="Automation & health" description="Backend worker cadence and integration status." />
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {WORKER_CADENCE.map((w) => (
            <div key={w.label} className="flex items-center justify-between gap-2 rounded-[8px] border px-3 py-[10px]">
              <div className="flex items-center gap-[7px] text-[12.5px]">
                <Activity className="size-[14px] text-muted-foreground" />
                {w.label}
              </div>
              <Badge variant="outline">{w.cadence}</Badge>
            </div>
          ))}
          <div className="flex items-center justify-between gap-2 rounded-[8px] border px-3 py-[10px]">
            <div className="flex items-center gap-[7px] text-[12.5px]">
              <Activity className="size-[14px] text-muted-foreground" />
              Fireflies webhook
            </div>
            <StatusBadge tone={healthTone(fireflies)}>
              {firefliesStatus === 'Checking' ? 'Checking…' : firefliesStatus}
            </StatusBadge>
          </div>
          <div className="flex items-center justify-between gap-2 rounded-[8px] border px-3 py-[10px]">
            <div className="flex items-center gap-[7px] text-[12.5px]">
              <Activity className="size-[14px] text-muted-foreground" />
              Active ignore rules
            </div>
            <Badge variant="outline">{ignoreRules.length}</Badge>
          </div>
        </div>
      </section>

      {/* Integration endpoints */}
      <section className="rounded-[12px] border bg-card p-5 shadow-[var(--shadow-xs)]">
        <SectionHeader title="Integrations" description="Service endpoints (no secrets are stored in the browser)." />
        <div className="mt-4 space-y-2">
          {endpoints.map((e) => (
            <div key={e.label} className="flex items-center justify-between gap-2 rounded-[8px] border px-3 py-[10px] text-[12.5px]">
              <div className="flex items-center gap-[7px]">
                <Plug className="size-[14px] text-muted-foreground" />
                {e.label}
              </div>
              <code className="truncate font-mono text-[11px] text-muted-foreground">{e.url}</code>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
