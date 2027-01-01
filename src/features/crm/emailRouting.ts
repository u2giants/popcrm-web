import { idOf, label } from '@/features/crm/format'
import type { CrmEmailMessage, CrmEmailSuggestion, Customer } from '@/lib/types'

// The one browser-side rule for a person's routing change, used by the Email
// Routing table (single cell, bulk and sender sweep) and the email side panel.
// The six-hourly `reroute` job leaves a customer alone only on rows marked
// MANUAL, so every screen must save through here (issue #100).

export interface EmailRoute {
  company: string | null
  department: string | null
  program: string | null
}

export interface ManualRouteEdit extends Partial<EmailRoute> {
  status?: string
}

export type ManualRouteResult =
  | (EmailRoute & { routing_status: string; routing_method: 'MANUAL' })
  | { routing_status: string }

const METHOD_LABELS: Record<string, string> = {
  DETERMINISTIC: 'Rule match',
  AI: 'AI classify',
  AI_ROUTER: 'AI classify',
  MANUAL: 'Manual',
  THREAD_EMAIL_DOMAIN: 'Address in the message',
  PO_NUMBER: 'PO number',
  SALES_ORDER_NUMBER: 'Sales order number',
}

export function methodLabel(method: string): string {
  return METHOD_LABELS[method] ?? label(method)
}

/** Status that matches what has been assigned, so it never contradicts the levels. */
export function statusForRoute(company: string | null, department: string | null, program: string | null) {
  if (program) return 'ROUTED'
  if (department) return 'COMPANY_DEPT'
  if (company) return 'COMPANY_ONLY'
  return 'UNROUTED'
}

export function routeOf(row: CrmEmailMessage): EmailRoute & { status: string } {
  return {
    company: idOf(row.retailer) || null,
    department: idOf(row.department) || null,
    program: idOf(row.opportunity) || null,
    status: row.routing_status || 'UNROUTED',
  }
}

/**
 * What to save for a person's edit, or null when nothing changed. A changed
 * level clears the levels below it unless the edit names them too. When only
 * the status was picked, only the status is returned.
 */
export function manualRouteChange(
  current: EmailRoute & { status: string },
  change: ManualRouteEdit,
): ManualRouteResult | null {
  const pick = (next: string | null | undefined, now: string | null, parentChanged: boolean) =>
    next !== undefined ? next || null : parentChanged ? null : now

  const company = pick(change.company, current.company, false)
  const companyChanged = company !== current.company
  const department = pick(change.department, current.department, companyChanged)
  const departmentChanged = department !== current.department
  const program = pick(change.program, current.program, companyChanged || departmentChanged)

  if (companyChanged || departmentChanged || program !== current.program) {
    return {
      company,
      department,
      program,
      routing_status: statusForRoute(company, department, program),
      routing_method: 'MANUAL',
    }
  }
  if (change.status && change.status !== current.status) return { routing_status: change.status }
  return null
}

/** What accepting a suggestion files: the program with its own customer and department, or the customer. */
export function suggestionRoute(row: CrmEmailSuggestion) {
  const { company, department, program } = row.suggested
  const change = manualRouteChange(
    { company: row.company_id, department: row.department_id, program: null, status: row.routing_status || 'UNROUTED' },
    {
      company: company?.id,
      ...(program ? { department: department?.id ?? null, program: program.id } : {}),
    },
  )
  if (!change || !('company' in change)) throw new Error('This suggestion would not change the email.')
  return change
}

/**
 * The email fields for a change. Levels become full relation objects because
 * the save hook shows them before the server answers. An id missing from its
 * map (an archived program, say) is kept as an id, never turned into null (#50).
 */
export function routeFields(
  change: ManualRouteResult,
  maps: {
    customerById: Map<string, Customer>
    departmentById: ReadonlyMap<string, Exclude<CrmEmailMessage['department'], string | null>>
    opportunityById: ReadonlyMap<string, Exclude<CrmEmailMessage['opportunity'], string | null>>
  },
): Partial<CrmEmailMessage> {
  if (!('company' in change)) return change
  const { company, department, program, routing_status, routing_method } = change
  return {
    retailer: company ? maps.customerById.get(company) ?? company : null,
    department: department ? maps.departmentById.get(department) ?? department : null,
    opportunity: program ? maps.opportunityById.get(program) ?? program : null,
    routing_status,
    routing_method,
  }
}
