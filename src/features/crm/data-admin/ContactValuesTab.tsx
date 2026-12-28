import { useMemo } from 'react'
import { SectionHeader } from '@/components/app/AppPage'
import { ErrorState, LoadingState } from '@/components/app/states'
import { contactTitleValues } from '@/features/crm/pages/_shared'
import { listData, useAllContactsQuery } from '@/features/crm/queries'
import { ValueList } from './ValueList'

export function ContactValuesTab({ active }: { active: boolean }) {
  const contactsQuery = useAllContactsQuery(-1, active)
  const contacts = listData(contactsQuery.data)
  const titleValues = useMemo(
    () => contactTitleValues(contacts.map((b) => b.job_title)),
    [contacts],
  )

  if (contactsQuery.isError) return <ErrorState onRetry={() => void contactsQuery.refetch()} />
  if (contactsQuery.isPending) return <LoadingState />

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="rounded-[8px] border bg-card p-4 shadow-[var(--shadow-xs)]">
        <SectionHeader
          title="Current Contact Values"
          description="Global titles shared by every customer, plus any other values on contact records."
        />
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <ValueList title="Titles" values={titleValues} />
        </div>
      </section>
    </div>
  )
}
