import type { CrmContact } from '@/features/crm/contact'
import { useMemo } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import {
  archiveContact,
  archiveCustomer,
  archiveOpportunity,
  createContact,
  createIgnoreRule,
  createNote,
  createOpportunity,
  createTask,
  createDepartment,
  deleteDepartment,
  deleteIgnoreRule,
  deleteMeetingNote,
  deleteNote,
  deleteTask,
  fetchCustomerBrands,
  fetchCustomerCounts,
  fetchCustomerSegment,
  fetchCustomerSegmentCounts,
  fetchAiModelConfigs,
  fetchAllContacts,
  fetchApprovalThreads,
  fetchContactSegment,
  fetchContactSegmentCounts,
  fetchDepartments,
  fetchEmailStageCounts,
  fetchEmailStagePage,
  fetchEmailSuggestions,
  decideEmailSuggestion,
  fetchEmailsFor,
  fetchIgnoreRules,
  mergeCustomers,
  renameDivision,
  routeSenderBacklog,
  mergeContacts,
  previewCustomerMerge,
  fetchIngestedDomains,
  fetchCustomerIngestedDomains,
  decideMeeting,
  fetchMeetingNotes,
  fetchUnsureMeetings,
  type MeetingDecision,
  fetchNotes,
  fetchOpportunities,
  fetchOverviewCounts,
  fetchOverviewEmailCounts,
  fetchOverviewEmailVolume,
  fetchOverviewPendingApprovals,
  fetchOverviewPipelineStages,
  fetchOverviewRecentMeetings,
  fetchOverviewRecentUnrouted,
  fetchCustomerPickerList,
  fetchRetailers,
  fetchTasks,
  setOpportunityStage,
  setRetailerLogo,
  updateApprovalThread,
  updateContact,
  fetchDefunctContacts,
  setContactDefunct,
  type DefunctReason,
  updateDepartment,
  updateEmailMessage,
  updateIngestedDomain,
  updateMeetingNote,
  updateNote,
  setProspectEnabled,
  updateRetailer,
  createCustomer,
  fetchContactsByDomain,
  fetchContactsByEmail,
  fetchContactsForCustomer,
  fetchContactsForDepartment,
  updateTask,
  type CustomerBrand,
  type CustomerSegment,
  type CustomerSegmentCounts,
  type CustomerCountsMap,
  type ContactSegment,
  type ContactSegmentCounts,
  type EmailStage,
  type EmailStageCounts,
  type EmailsForFilter,
} from './api'
import { FIREFLIES_HEALTH_URL } from './constants'
import { relatedName } from './format'
import { useLivePollInterval } from './liveUpdates'
import { optimisticUpdate } from './optimisticUpdate'
import { refreshAfter, refreshAfterContacts, refreshEverything, showInContactLists } from './cacheMap'
import { crmFamilies, crmKeys } from './queryKeys'
import type {
  CrmDepartment,
  CrmEmailMessage,
  CrmEmailSuggestion,
  CrmIgnoreRule,
  CrmIngestedDomain,
  CrmLicensorApprovalThread,
  CrmMeetingNote,
  CrmNote,
  CrmOpportunity,
  CrmTask,
  Retailer,
} from '@/lib/types'

export { crmKeys }

export const crmQueryDefaults = {
  staleTime: 30_000,
  gcTime: 10 * 60_000,
  refetchOnWindowFocus: true,
  refetchOnReconnect: true,
} as const

const EMPTY_LIST: never[] = []

export function listData<T>(data: T[] | undefined): T[] {
  return data ?? EMPTY_LIST
}

function prependMatchingLists<T extends { id: string }>(queryClient: QueryClient, prefix: readonly unknown[], row: T) {
  queryClient.setQueriesData<T[]>({ queryKey: prefix }, (rows) => (rows ? [row, ...rows] : rows))
}

export function useFirefliesHealth() {
  return useQuery({
    queryKey: crmKeys.fireflies(),
    queryFn: async () => {
      try {
        const res = await fetch(FIREFLIES_HEALTH_URL)
        return res.ok
      } catch {
        // A network-level failure (blocked URL, DNS, offline) means the check
        // ran and the service is unreachable. Returning `false` keeps the
        // error out of the query state so no surface can mistake an errored
        // check (data undefined) for healthy (#54).
        return false
      }
    },
    staleTime: 60_000,
    gcTime: 10 * 60_000,
    refetchInterval: 120_000,
    retry: 1,
  })
}

export function useOpportunitiesQuery(limit = -1) {
  return useQuery({ queryKey: crmKeys.opportunities(limit), queryFn: () => fetchOpportunities(limit), ...crmQueryDefaults })
}

export function useRetailersQuery(limit = -1) {
  return useQuery({ queryKey: crmKeys.retailers(limit), queryFn: () => fetchRetailers(limit), ...crmQueryDefaults, staleTime: 2 * 60_000 })
}

/**
 * Brand marks (logo + domain) for every customer, keyed by id. Kept separate
 * from the segment/picker feeds because those either filter out non-curated
 * customers or drop `domain`, which is what the Customer column needs to draw a
 * real logo instead of an initials badge.
 */
export function useCustomerBrandsQuery() {
  return useQuery({
    queryKey: crmKeys.customerBrands(),
    queryFn: fetchCustomerBrands,
    ...crmQueryDefaults,
    staleTime: 5 * 60_000,
  })
}

/** Same brand feed, keyed by customer id for per-row lookups. */
export function useCustomerBrandMap(): Map<string, CustomerBrand> {
  const brands = useCustomerBrandsQuery().data
  return useMemo(() => new Map((brands ?? []).map((b) => [b.id, b])), [brands])
}

/**
 * Resolve any customer relation to the name actually shown in the UI: the
 * display name when the customer has one, otherwise the legal name. Sorting and
 * filtering must use this — TRANSWORLD ENTERTAINMENT trading as "FYE" belongs
 * under F where the reader sees it, not under T.
 */
export function useCustomerDisplayName(): (value: Parameters<typeof relatedName>[0]) => string {
  const brands = useCustomerBrandMap()
  return useMemo(
    () => (value) => {
      const id = value && typeof value === 'object' ? (value as { id?: string }).id ?? '' : ''
      return relatedName((id ? brands.get(id) : null) ?? value)
    },
    [brands],
  )
}

export function useCustomerSegmentQuery(segment: CustomerSegment, limit = -1, enabled = true) {
  return useQuery({
    queryKey: crmKeys.customerSegment(segment, limit),
    queryFn: () => fetchCustomerSegment(segment, limit),
    ...crmQueryDefaults,
    enabled,
    staleTime: 2 * 60_000,
  })
}

/** Status-aware Customer picker feed (api.crm_customer_picker_list). */
export function useCustomerPickerQuery(limit = -1, enabled = true) {
  return useQuery({
    queryKey: crmKeys.customerPicker(limit),
    queryFn: () => fetchCustomerPickerList(limit),
    ...crmQueryDefaults,
    enabled,
    staleTime: 2 * 60_000,
  })
}

export function useCustomerSegmentCountsQuery() {
  return useQuery<CustomerSegmentCounts>({
    queryKey: crmKeys.customerSegmentCounts(),
    queryFn: fetchCustomerSegmentCounts,
    ...crmQueryDefaults,
    staleTime: 30_000,
  })
}

export function useIngestedDomainsQuery(limit = -1) {
  return useQuery({ queryKey: crmKeys.ingestedDomains(limit), queryFn: () => fetchIngestedDomains(limit), ...crmQueryDefaults })
}

export function useCustomerIngestedDomainsQuery(customerId: string | null | undefined) {
  return useQuery({
    queryKey: crmKeys.customerIngestedDomains(customerId ?? ''),
    queryFn: () => fetchCustomerIngestedDomains(customerId as string),
    enabled: !!customerId,
    ...crmQueryDefaults,
  })
}

export function useUpdateIngestedDomainMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, values }: { id: string; values: Partial<CrmIngestedDomain> }) =>
      updateIngestedDomain(id, values),
    onMutate: ({ id, values }) => optimisticUpdate<CrmIngestedDomain>(queryClient, [crmFamilies.ingestedDomains], id, values),
    onError: (_error, _vars, undo) => undo?.(),
    onSettled: () => refreshAfter(queryClient, 'ingestedDomain'),
  })
}

/** The contacts saved under one email address; idle when there is no address (#120). */
export function useContactsByEmailQuery(address: string | null | undefined) {
  return useQuery({
    queryKey: crmKeys.contactsByEmail(address ?? ''),
    queryFn: () => fetchContactsByEmail(address as string),
    enabled: !!address,
    ...crmQueryDefaults,
  })
}

/** One customer's contacts (api.crm_contact_list by company_id), not the whole table (#57). */
export function useContactsForCustomerQuery(customerId: string | null | undefined) {
  return useQuery({
    queryKey: crmKeys.contactsForCustomer(customerId ?? ''),
    queryFn: () => fetchContactsForCustomer(customerId as string),
    enabled: !!customerId,
    ...crmQueryDefaults,
  })
}

/** One department's contacts (api.crm_contact_list by department_id), not the whole table (#57). */
export function useContactsForDepartmentQuery(departmentId: string | null | undefined) {
  return useQuery({
    queryKey: crmKeys.contactsForDepartment(departmentId ?? ''),
    queryFn: () => fetchContactsForDepartment(departmentId as string),
    enabled: !!departmentId,
    ...crmQueryDefaults,
  })
}

export function useContactSegmentQuery(segment: Exclude<ContactSegment, 'all'>, limit = -1, enabled = true) {
  return useQuery({
    queryKey: crmKeys.contactSegment(segment, limit),
    queryFn: () => fetchContactSegment(segment, limit),
    ...crmQueryDefaults,
    enabled,
  })
}

/**
 * Every contact: the one full copy that the Contacts "All" tab and every
 * contact picker share (#120). To show one person, customer or department, use
 * the scoped hooks above instead.
 */
export function useAllContactsQuery(limit = -1, enabled = true) {
  return useQuery({
    queryKey: crmKeys.allContacts(limit),
    queryFn: () => fetchAllContacts(limit),
    ...crmQueryDefaults,
    enabled,
  })
}

export function useContactSegmentCountsQuery() {
  return useQuery<ContactSegmentCounts>({
    queryKey: crmKeys.contactSegmentCounts(),
    queryFn: fetchContactSegmentCounts,
    ...crmQueryDefaults,
    staleTime: 15_000,
  })
}

/**
 * Contact/program count columns for the customers table, from the
 * api.crm_customer_counts() aggregate (#57). Consumers must render '—' on
 * isError — never 0 — so a failed lookup cannot read as real data.
 */
export function useCustomerCountsQuery() {
  return useQuery<CustomerCountsMap>({
    queryKey: crmKeys.customerCounts(),
    queryFn: fetchCustomerCounts,
    ...crmQueryDefaults,
    staleTime: 2 * 60_000,
  })
}

export function useDepartmentsQuery(limit = -1) {
  return useQuery({ queryKey: crmKeys.departments(limit), queryFn: () => fetchDepartments(limit), ...crmQueryDefaults, staleTime: 2 * 60_000 })
}

/**
 * One record's email history with its real count (#40): the page rows plus the
 * full-history total from api.crm_emails_for_count, so a drawer shows the
 * record's own emails however old they are, not the newest 500 company-wide.
 * Pass null to disable (drawer closed / record without the filter value).
 */
export function useEmailsForQuery(filter: EmailsForFilter | null, limit: number) {
  const query = useQuery({
    queryKey: crmKeys.emailsFor(filter ?? {}, limit),
    queryFn: () => fetchEmailsFor(filter as EmailsForFilter, limit),
    enabled: !!filter,
    ...crmQueryDefaults,
    staleTime: 10_000,
    refetchInterval: 45_000,
  })
  return {
    rows: query.data?.rows ?? [],
    total: query.data?.total ?? null,
    isLoading: query.isLoading,
    isError: query.isError,
    error: query.error,
    refetch: () => void query.refetch(),
  }
}

export function useEmailStageCountsQuery() {
  const refetchInterval = useLivePollInterval()
  return useQuery<EmailStageCounts>({
    queryKey: crmKeys.emailStageCounts(),
    queryFn: fetchEmailStageCounts,
    ...crmQueryDefaults,
    staleTime: 10_000,
    refetchInterval,
  })
}

export function useEmailStagePageQuery(stage: EmailStage | 'all', limit: number, offset: number) {
  const refetchInterval = useLivePollInterval()
  return useQuery({
    queryKey: crmKeys.emailStagePage(stage, limit, offset),
    queryFn: () => fetchEmailStagePage(stage, limit, offset),
    ...crmQueryDefaults,
    placeholderData: keepPreviousData,
    staleTime: 10_000,
    refetchInterval,
  })
}

export function useEmailSuggestionsQuery() {
  const refetchInterval = useLivePollInterval()
  return useQuery({
    queryKey: crmKeys.emailSuggestions(),
    queryFn: fetchEmailSuggestions,
    ...crmQueryDefaults,
    staleTime: 10_000,
    refetchInterval,
  })
}

export function useDecideEmailSuggestionMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ row, accept }: { row: CrmEmailSuggestion; accept: boolean }) => decideEmailSuggestion(row, accept),
    onSettled: () => refreshAfter(queryClient, 'email'),
  })
}

export function useMeetingsQuery(limit = -1) {
  return useQuery({ queryKey: crmKeys.meetings(limit), queryFn: () => fetchMeetingNotes(limit), ...crmQueryDefaults, refetchInterval: 90_000 })
}

/** Meetings that wait for a person to say keep or leave out (issue #178). */
export function useUnsureMeetingsQuery() {
  return useQuery({ queryKey: crmKeys.unsureMeetings(), queryFn: fetchUnsureMeetings, ...crmQueryDefaults })
}

export function useIgnoreRulesQuery() {
  return useQuery({ queryKey: crmKeys.ignoreRules(), queryFn: fetchIgnoreRules, ...crmQueryDefaults, staleTime: 2 * 60_000 })
}

export function useAiConfigsQuery() {
  return useQuery({ queryKey: crmKeys.aiConfigs(), queryFn: fetchAiModelConfigs, ...crmQueryDefaults, staleTime: 2 * 60_000 })
}

export function useNotesQuery(limit = -1) {
  return useQuery({ queryKey: crmKeys.notes(limit), queryFn: () => fetchNotes(limit), ...crmQueryDefaults, refetchInterval: 90_000 })
}

export function useTasksQuery(limit = -1) {
  return useQuery({
    queryKey: crmKeys.tasks(limit),
    queryFn: () => fetchTasks(limit),
    ...crmQueryDefaults,
    staleTime: 15_000,
    refetchInterval: 60_000,
  })
}

export function useApprovalsQuery(limit = -1) {
  return useQuery({ queryKey: crmKeys.approvals(limit), queryFn: () => fetchApprovalThreads(limit), ...crmQueryDefaults })
}

// Overview + Sidebar aggregates. One hook per failure group, all on shared
// cache keys so the sidebar and the Overview page reuse the same responses
// instead of each issuing its own network call. See
// docs/overview-aggregate-inventory.md.
const overviewDefaults = {
  ...crmQueryDefaults,
  staleTime: 45_000,
  refetchInterval: 90_000,
} as const

export function useOverviewCountsQuery() {
  return useQuery({ queryKey: crmKeys.overviewCounts(), queryFn: fetchOverviewCounts, ...overviewDefaults })
}

export function useOverviewEmailCountsQuery() {
  return useQuery({ queryKey: crmKeys.overviewEmailCounts(), queryFn: fetchOverviewEmailCounts, ...overviewDefaults })
}

export function useOverviewPipelineQuery() {
  return useQuery({ queryKey: crmKeys.overviewPipeline(), queryFn: fetchOverviewPipelineStages, ...overviewDefaults })
}

export function useOverviewEmailVolumeQuery(weeks = 12) {
  return useQuery({
    queryKey: crmKeys.overviewEmailVolume(weeks),
    queryFn: () => fetchOverviewEmailVolume(weeks),
    ...overviewDefaults,
  })
}

export function useOverviewRecentUnroutedQuery(limit = 6) {
  return useQuery({
    queryKey: crmKeys.overviewRecentUnrouted(limit),
    queryFn: () => fetchOverviewRecentUnrouted(limit),
    ...overviewDefaults,
  })
}

export function useOverviewRecentMeetingsQuery(limit = 6) {
  return useQuery({
    queryKey: crmKeys.overviewRecentMeetings(limit),
    queryFn: () => fetchOverviewRecentMeetings(limit),
    ...overviewDefaults,
  })
}

export function useOverviewPendingApprovalsQuery(limit = 6) {
  return useQuery({
    queryKey: crmKeys.overviewPendingApprovals(limit),
    queryFn: () => fetchOverviewPendingApprovals(limit),
    ...overviewDefaults,
  })
}

export function useUpdateTaskMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, values }: { id: string; values: Partial<CrmTask> }) => updateTask(id, values),
    onMutate: ({ id, values }) => optimisticUpdate<CrmTask>(queryClient, [crmFamilies.tasks], id, values),
    onError: (_error, _vars, undo) => undo?.(),
    onSettled: () => refreshAfter(queryClient, 'task'),
  })
}

export function useUpdateEmailMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, values }: { id: string; values: Partial<CrmEmailMessage> }) => updateEmailMessage(id, values),
    onMutate: ({ id, values }) => optimisticUpdate<CrmEmailMessage>(queryClient, [crmFamilies.emails], id, values),
    onError: (_error, _vars, undo) => undo?.(),
    onSettled: () => refreshAfter(queryClient, 'email'),
  })
}

/** Files a message under a department with its sender's backlog; `values` is what the clicked row shows meanwhile. */
export function useRouteSenderBacklogMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, departmentId }: { id: string; departmentId: string; values: Partial<CrmEmailMessage> }) =>
      routeSenderBacklog(id, departmentId),
    onMutate: ({ id, values }) => optimisticUpdate<CrmEmailMessage>(queryClient, [crmFamilies.emails], id, values),
    onError: (_error, _vars, undo) => undo?.(),
    onSettled: () => refreshAfter(queryClient, 'email'),
  })
}

export function useCustomerMergePreviewsQuery(survivorId: string | null, loserIds: string[]) {
  return useQuery({
    queryKey: crmKeys.customerMergePreviews(survivorId, loserIds),
    queryFn: () => Promise.all(loserIds.map((loserId) => previewCustomerMerge(survivorId!, loserId))),
    enabled: Boolean(survivorId && loserIds.length),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
}

export function useMergeCustomersMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: mergeCustomers,
    onSettled: () => refreshEverything(queryClient),
  })
}

export function useContactsByDomainQuery(domain: string | null) {
  return useQuery({
    queryKey: crmKeys.contactsByDomain(domain ?? ''),
    queryFn: () => fetchContactsByDomain(domain as string),
    enabled: !!domain,
    ...crmQueryDefaults,
  })
}

export function useCreateCustomerMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: createCustomer,
    // A new customer changes pickers, customer lists, domain links and contacts.
    onSettled: () => refreshEverything(queryClient),
  })
}

export function useSetProspectEnabledMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => setProspectEnabled(id, enabled),
    // Changes the customer lists and every customer picker.
    onSettled: () => refreshEverything(queryClient),
  })
}

export function useUpdateCustomerMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, values }: { id: string; values: Partial<Retailer> }) => updateRetailer(id, values),
    onMutate: async ({ id, values }) => {
      const undoCustomer = await optimisticUpdate<Retailer>(
        queryClient, [crmFamilies.retailers, crmFamilies.customerSegment], id, values,
      )
      if (typeof values.domain !== 'string') return undoCustomer
      const undoBrand = await optimisticUpdate<CustomerBrand>(
        queryClient, [crmFamilies.customerBrands], id, { domain: values.domain },
      )
      return () => { undoCustomer(); undoBrand() }
    },
    onError: (_error, _vars, undo) => undo?.(),
    onSuccess: (_result, { id, values }) => showInContactLists(queryClient, 'customer', id, values),
    onSettled: () => refreshAfter(queryClient, 'customer'),
  })
}

export function useSetCustomerLogoMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, logoUrl }: { id: string; logoUrl: string | null }) => setRetailerLogo(id, logoUrl),
    onMutate: ({ id, logoUrl }) => optimisticUpdate<Retailer | CustomerBrand>(queryClient, [
      crmFamilies.retailers, crmFamilies.customerSegment, crmFamilies.customerBrands,
    ], id, { logo_url: logoUrl }),
    onError: (_error, _vars, undo) => undo?.(),
    onSettled: () => refreshAfter(queryClient, 'customer'),
  })
}

/**
 * `values` is what is saved. `display`, when given, is what lists show until
 * the refresh: linked records in full, so a cell reads a name and not an id (#113).
 */
interface EditWithDisplay<T> {
  id: string
  values: Partial<T>
  display?: Partial<T>
}

export function useUpdateContactMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, values }: EditWithDisplay<CrmContact>) => updateContact(id, values),
    onMutate: async ({ id, display }) =>
      display &&
      optimisticUpdate<CrmContact>(
        queryClient,
        [crmFamilies.contactSegment, crmFamilies.allContacts, crmFamilies.ingestedContacts],
        id,
        display,
      ),
    onError: (_error, _vars, undo) => undo?.(),
    onSettled: (_result, _error, { id }) => refreshAfterContacts(queryClient, [id]),
  })
}

export function useCreateContactMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: createContact,
    // A failure names no contact, and may come after the contact was saved.
    onSettled: (created) =>
      created ? refreshAfterContacts(queryClient, [created.id]) : refreshAfter(queryClient, 'contact'),
  })
}

export function useArchiveContactMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: archiveContact,
    onSettled: (_result, _error, id) => refreshAfterContacts(queryClient, [id]),
  })
}

export function useMergeContactsMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ keepId, dropId }: { keepId: string; dropId: string }) => mergeContacts(keepId, dropId),
    // A merge moves links across emails, meetings, notes, tasks and programs,
    // so refresh everything (same as the customer merge).
    onSettled: () => refreshEverything(queryClient),
  })
}

export function useCreateOpportunityMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: createOpportunity,
    onSettled: () => refreshAfter(queryClient, 'opportunity'),
  })
}

export function useArchiveOpportunityMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: archiveOpportunity,
    onSettled: () => refreshAfter(queryClient, 'opportunity'),
  })
}

export function useArchiveCustomerMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: archiveCustomer,
    // Same surfaces as the customer merge: every customer-derived list.
    onSettled: () => refreshEverything(queryClient),
  })
}

export function useCreateTaskMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: createTask,
    onSettled: () => refreshAfter(queryClient, 'task'),
  })
}

export function useDeleteNoteMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deleteNote,
    onSettled: () => refreshAfter(queryClient, 'note'),
  })
}

export function useDeleteTaskMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deleteTask,
    onSettled: () => refreshAfter(queryClient, 'task'),
  })
}

export function useDeleteMeetingMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deleteMeetingNote,
    onSettled: () => refreshAfter(queryClient, 'meeting'),
  })
}

export function useSetOpportunityStageMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, stage }: { id: string; stage: string }) => setOpportunityStage(id, stage),
    onMutate: ({ id, stage }) => optimisticUpdate<CrmOpportunity>(queryClient, [crmFamilies.opportunities], id, { stage }),
    onError: (_error, _vars, undo) => undo?.(),
    onSettled: () => refreshAfter(queryClient, 'opportunity'),
  })
}

export function useUpdateNoteMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, values }: { id: string; values: Partial<CrmNote> }) => updateNote(id, values),
    onMutate: ({ id, values }) => optimisticUpdate<CrmNote>(queryClient, [crmFamilies.notes], id, values),
    onError: (_error, _vars, undo) => undo?.(),
    onSettled: () => refreshAfter(queryClient, 'note'),
  })
}

export function useCreateNoteMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (values: Partial<CrmNote>) => createNote(values),
    onSuccess: (note) => {
      prependMatchingLists<CrmNote>(queryClient, crmFamilies.notes, note)
    },
    onSettled: () => refreshAfter(queryClient, 'note'),
  })
}

export function useCreateIgnoreRuleMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (values: Partial<CrmIgnoreRule>) => createIgnoreRule(values),
    onSuccess: (rule) => prependMatchingLists<CrmIgnoreRule>(queryClient, crmFamilies.ignoreRules, rule),
    onSettled: () => refreshAfter(queryClient, 'ignoreRule'),
  })
}

export function useDeleteIgnoreRuleMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deleteIgnoreRule,
    // Drop the row only after the delete resolved (never optimistically —
    // issue #38 rule); deleting a rule does not un-skip what it skipped.
    onSuccess: (_result, id) => {
      queryClient.setQueriesData<CrmIgnoreRule[]>({ queryKey: crmFamilies.ignoreRules }, (rows) =>
        rows?.filter((rule) => rule.id !== id),
      )
    },
    onSettled: () => refreshAfter(queryClient, 'ignoreRule'),
  })
}

export function useUpdateDepartmentMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, values }: {
      id: string
      values: Partial<CrmDepartment>
      display?: Pick<CrmDepartment, 'retailer' | 'primary_buyer'>
    }) => updateDepartment(id, values),
    onMutate: ({ id, values, display }) => display
      ? optimisticUpdate<CrmDepartment>(queryClient, [crmFamilies.departments], id, { ...values, ...display })
      : undefined,
    onError: (_error, _vars, undo) => undo?.(),
    onSuccess: (_result, { id, values }) => showInContactLists(queryClient, 'department', id, values),
    onSettled: () => refreshAfter(queryClient, 'department'),
  })
}

export function useCreateDepartmentMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (values: Partial<CrmDepartment>) => createDepartment(values),
    onSuccess: (department) => {
      prependMatchingLists<CrmDepartment>(queryClient, crmFamilies.departments, department)
    },
    onSettled: () => refreshAfter(queryClient, 'department'),
  })
}

export function useDeleteDepartmentMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteDepartment(id),
    onSuccess: (_result, id) => {
      queryClient.setQueryData<CrmDepartment[]>(crmKeys.departments(-1), (rows) => rows?.filter((d) => d.id !== id))
    },
    onSettled: () => refreshAfter(queryClient, 'department'),
  })
}

export function useRenameDivisionMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ from, to }: { from: string; to: string }) => renameDivision(from, to),
    onSettled: () => refreshAfter(queryClient, 'department', 'opportunity'),
  })
}

export function useUpdateMeetingMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, values }: EditWithDisplay<CrmMeetingNote>) => updateMeetingNote(id, values),
    onMutate: async ({ id, display }) =>
      display && optimisticUpdate<CrmMeetingNote>(queryClient, [crmFamilies.meetings], id, display),
    onError: (_error, _vars, undo) => undo?.(),
    onSettled: () => refreshAfter(queryClient, 'meeting'),
  })
}

export function useDecideMeetingMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ meetingId, verdict }: { meetingId: string; verdict: MeetingDecision }) => decideMeeting(meetingId, verdict),
    onSettled: () => refreshAfter(queryClient, 'meeting'),
  })
}

export function useUpdateApprovalMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, values }: { id: string; values: Partial<CrmLicensorApprovalThread> }) => updateApprovalThread(id, values),
    onSettled: () => refreshAfter(queryClient, 'approval'),
  })
}

export function useDefunctContactsQuery() {
  return useQuery({ queryKey: crmKeys.defunctContacts(), queryFn: fetchDefunctContacts, ...crmQueryDefaults })
}

export function useSetContactDefunctMutation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: DefunctReason | null }) => setContactDefunct(id, reason),
    onSettled: () => refreshAfter(queryClient, 'defunctContact'),
  })
}
