/**
 * The cache address of every CRM list and figure (issue #103).
 *
 * A family is the shared start of a key: refreshing it covers every limit, page
 * or record under it. Which families a change refreshes is decided in
 * `cacheMap.ts`, and its test fails if a family is missing there.
 */
import type { ContactSegment, CustomerSegment, EmailsForFilter } from './api'

const CRM = ['crm'] as const

export const crmFamilies = {
  opportunities: [...CRM, 'opportunities'],
  retailers: [...CRM, 'retailers'],
  customerSegment: [...CRM, 'customerSegment'],
  customerSegmentCounts: [...CRM, 'customerSegmentCounts'],
  customerCounts: [...CRM, 'customerCounts'],
  customerBrands: [...CRM, 'customerBrands'],
  customerPicker: [...CRM, 'customerPicker'],
  customerMergePreviews: [...CRM, 'customerMergePreviews'],
  ingestedDomains: [...CRM, 'ingestedDomains'],
  ingestedContacts: [...CRM, 'ingestedContacts'],
  contactSegment: [...CRM, 'contactSegment'],
  allContacts: [...CRM, 'allContacts'],
  contactSegmentCounts: [...CRM, 'contactSegmentCounts'],
  contactsByDomain: [...CRM, 'contactsByDomain'],
  defunctContacts: [...CRM, 'defunctContacts'],
  departments: [...CRM, 'departments'],
  emails: [...CRM, 'emails'],
  emailsFor: [...CRM, 'emailsFor'],
  emailStageCounts: [...CRM, 'emailStageCounts'],
  emailSuggestions: [...CRM, 'emailSuggestions'],
  meetings: [...CRM, 'meetings'],
  unsureMeetings: [...CRM, 'unsureMeetings'],
  ignoreRules: [...CRM, 'ignoreRules'],
  aiConfigs: [...CRM, 'aiConfigs'],
  notes: [...CRM, 'notes'],
  tasks: [...CRM, 'tasks'],
  approvals: [...CRM, 'approvals'],
  commandSearch: [...CRM, 'commandSearch'],
  fireflies: [...CRM, 'fireflies'],
  // Overview page and sidebar figures.
  overviewCounts: [...CRM, 'stats', 'counts'],
  overviewEmailCounts: [...CRM, 'stats', 'emailCounts'],
  overviewPipeline: [...CRM, 'stats', 'pipeline'],
  overviewEmailVolume: [...CRM, 'stats', 'emailVolume'],
  overviewRecentUnrouted: [...CRM, 'stats', 'recentUnrouted'],
  overviewRecentMeetings: [...CRM, 'stats', 'recentMeetings'],
  overviewPendingApprovals: [...CRM, 'stats', 'pendingApprovals'],
} as const

export type QueryFamily = keyof typeof crmFamilies

export const crmKeys = {
  all: CRM,
  overviewCounts: () => crmFamilies.overviewCounts,
  overviewEmailCounts: () => crmFamilies.overviewEmailCounts,
  overviewPipeline: () => crmFamilies.overviewPipeline,
  overviewEmailVolume: (weeks = 12) => [...crmFamilies.overviewEmailVolume, { weeks }] as const,
  overviewRecentUnrouted: (limit = 6) => [...crmFamilies.overviewRecentUnrouted, { limit }] as const,
  overviewRecentMeetings: (limit = 6) => [...crmFamilies.overviewRecentMeetings, { limit }] as const,
  overviewPendingApprovals: (limit = 6) => [...crmFamilies.overviewPendingApprovals, { limit }] as const,
  fireflies: () => crmFamilies.fireflies,
  opportunities: (limit = -1) => [...crmFamilies.opportunities, { limit }] as const,
  retailers: (limit = -1) => [...crmFamilies.retailers, { limit }] as const,
  customerSegment: (segment: CustomerSegment, limit = -1) => [...crmFamilies.customerSegment, segment, { limit }] as const,
  customerSegmentCounts: () => crmFamilies.customerSegmentCounts,
  // One aggregate call for the CustomersPage count columns (#57).
  customerCounts: () => crmFamilies.customerCounts,
  ingestedDomains: (limit = -1) => [...crmFamilies.ingestedDomains, { limit }] as const,
  customerIngestedDomains: (customerId: string) => [...crmFamilies.ingestedDomains, 'customer', customerId] as const,
  // Scoped contact feeds for the drawers (#57): keyed by the exact scope so a
  // customer drawer and a department drawer never share a cache entry.
  contactsForCustomer: (customerId: string) => [...crmFamilies.ingestedContacts, 'customer', customerId] as const,
  contactsForDepartment: (departmentId: string) => [...crmFamilies.ingestedContacts, 'department', departmentId] as const,
  // One sender's contact (#120). Under the same prefix, so contact edits refresh it.
  contactsByEmail: (address: string) => [...crmFamilies.ingestedContacts, 'email', address] as const,
  contactSegment: (segment: Exclude<ContactSegment, 'all'>, limit = -1) => [...crmFamilies.contactSegment, segment, { limit }] as const,
  allContacts: (limit = -1) => [...crmFamilies.allContacts, { limit }] as const,
  contactSegmentCounts: () => crmFamilies.contactSegmentCounts,
  departments: (limit = -1) => [...crmFamilies.departments, { limit }] as const,
  emails: (limit = -1) => [...crmFamilies.emails, { limit }] as const,
  // One record's emails (api.crm_emails_for_page/_count, #40). The filter is
  // normalized to explicit nulls so {companyId: undefined} and {} hash alike.
  emailsFor: (filter: EmailsForFilter, limit: number) =>
    [...crmFamilies.emailsFor, { companyId: filter.companyId ?? null, sender: filter.sender ?? null, opportunityId: filter.opportunityId ?? null }, { limit }] as const,
  emailStageCounts: () => crmFamilies.emailStageCounts,
  emailSuggestions: () => crmFamilies.emailSuggestions,
  emailStagePage: (stage: string, limit: number, offset: number) =>
    [...crmFamilies.emails, 'stagePage', { stage, limit, offset }] as const,
  meetings: (limit = -1) => [...crmFamilies.meetings, { limit }] as const,
  unsureMeetings: () => crmFamilies.unsureMeetings,
  ignoreRules: () => crmFamilies.ignoreRules,
  aiConfigs: () => crmFamilies.aiConfigs,
  notes: (limit = -1) => [...crmFamilies.notes, { limit }] as const,
  tasks: (limit = -1) => [...crmFamilies.tasks, { limit }] as const,
  approvals: (limit = -1) => [...crmFamilies.approvals, { limit }] as const,
  customerBrands: () => crmFamilies.customerBrands,
  customerPicker: (limit = -1) => [...crmFamilies.customerPicker, limit] as const,
  customerMergePreviews: (survivorId: string | null, loserIds: string[]) =>
    [...crmFamilies.customerMergePreviews, survivorId, loserIds] as const,
  contactsByDomain: (domain: string) => [...crmFamilies.contactsByDomain, domain] as const,
  defunctContacts: () => crmFamilies.defunctContacts,
  commandSearch: (term: string) => [...crmFamilies.commandSearch, term] as const,
}
