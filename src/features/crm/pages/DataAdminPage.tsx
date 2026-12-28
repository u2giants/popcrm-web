import { useState } from 'react'
import { AppPage, ListBar } from '@/components/app/AppPage'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ContactValuesTab } from '@/features/crm/data-admin/ContactValuesTab'
import { DepartmentsTab } from '@/features/crm/data-admin/DepartmentsTab'
import { DivisionsTab } from '@/features/crm/data-admin/DivisionsTab'
import { LogosTab } from '@/features/crm/data-admin/LogosTab'

const tabs = [
  { id: 'departments', title: 'Departments', Panel: DepartmentsTab },
  { id: 'logos', title: 'Logos', Panel: LogosTab },
  { id: 'contact-values', title: 'Contact Values', Panel: ContactValuesTab },
  { id: 'division-values', title: 'Divisions', Panel: DivisionsTab },
] as const

export function DataAdminPage() {
  const [tab, setTab] = useState('departments')
  const [visitedTabs, setVisitedTabs] = useState(() => new Set([tab]))

  function selectTab(value: string) {
    setTab(value)
    setVisitedTabs((visited) => visited.has(value) ? visited : new Set(visited).add(value))
  }

  return (
    <Tabs value={tab} onValueChange={selectTab} className="h-full min-h-0 gap-0">
      <AppPage
        listBar={
          <ListBar
            title="Data Admin"
            subtitle="Manage dropdown records and cleanup values"
            segments={
              <TabsList>
                {tabs.map(({ id, title }) => <TabsTrigger key={id} value={id}>{title}</TabsTrigger>)}
              </TabsList>
            }
          />
        }
      >
        {tabs.map(({ id, Panel }) => (
          <TabsContent key={id} value={id} forceMount hidden={tab !== id} className="p-4 sm:p-6 lg:p-8">
            {visitedTabs.has(id) && <Panel active={tab === id} />}
          </TabsContent>
        ))}
      </AppPage>
    </Tabs>
  )
}
