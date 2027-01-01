// App identity, sourced from Supabase Auth + app.profile (via api.current_user_profile).
// Legacy field names are retained (first_name/last_name/avatar/role) so existing
// UI (AppHeader, EmailRoutingPage, relatedName) keeps working unchanged.
export interface AppUser {
  id: string
  name?: string | null
  first_name: string | null
  last_name: string | null
  email: string | null
  avatar: string | null
  title?: string | null
  role: { id: string; name: string } | null
  roles?: string[]
}

// Admin-only user directory row from api.crm_admin_user_list() — powers the
// "Impersonate / view as" picker. Not the signed-in identity (that is AppUser).
export interface AdminUserSummary {
  id: string
  email: string | null
  display_name: string | null
  avatar_url: string | null
  status: string | null
  roles: string[]
  apps: string[]
  crm_access: boolean
}

interface NamedRelation {
  id: string
  name: string | null
}

export type CustomerRelation = NamedRelation & Partial<Omit<Customer, 'id' | 'name'>>
type ContactRelation = NamedRelation & Partial<Pick<CrmContact, 'email'>>
type DepartmentRelation = NamedRelation & Partial<Omit<CrmDepartment, 'id' | 'name'>>
type OpportunityRelation = NamedRelation & Partial<Omit<CrmOpportunity, 'id' | 'name'>>
type FactoryRelation = NamedRelation & Partial<Pick<Factory, 'display_name' | 'status'>>
type AssigneeRelation = NamedRelation & { email: string | null }

export interface Customer {
  id: string
  name: string
  // Short human name for dropdowns from the shared customer hub; fall back to
  // `name` when null (see customerLabel in features/crm/format).
  display_name?: string | null
  // Hub entity status: active | potential | inactive. Pickers default to
  // active/potential; ERP-imported rows are mostly inactive.
  status?: string | null
  domain: string | null
  logo_url?: string | null
  customer_status: string | null
  chain_type: string | null
  routing_aliases: string | null
  is_potential?: boolean | null
}

export interface CrmIngestedDomain {
  id: string
  domain: string
  display_name: string | null
  status: string | null
  email_count: number | null
  first_seen_at: string | null
  last_seen_at: string | null
  last_sender: string | null
  sample_subject: string | null
  updated_at: string | null
  customer_id: string | null
  customer_name: string | null
}

export interface CrmContact {
  id: string
  name: string
  first_name: string | null
  last_name: string | null
  email: string | null
  phone: string | null
  job_title: string | null
  scope: string | null
  customer: string | CustomerRelation | null
  department: string | DepartmentRelation | null
}

export interface Factory {
  id: string
  name: string
  // Vendor hub fields mirror the customer hub (see Customer): display_name is
  // the short dropdown name, status gates picker visibility.
  display_name?: string | null
  status?: string | null
  code?: string | null
  location: string | null
  contact_name: string | null
  contact_email: string | null
}

export interface Project {
  id: string
  title: string | null
}

export interface CrmDepartment {
  id: string
  name: string
  category: string | null
  division: string | null
  active: boolean | null
  customer: string | CustomerRelation | null
  primary_contact: string | ContactRelation | null
}

export interface CrmOpportunity {
  id: string
  name: string | null
  amount: string | number | null
  close_date: string | null
  stage: string | null
  program_type: string | null
  season_year: string | null
  division: string | null
  production_po_number: string | null
  sales_order_number: string | null
  hard_delivery_date: string | null
  ai_summary: string | null
  ai_state: string | null
  customer: string | CustomerRelation | null
  contact: string | ContactRelation | null
  department: string | DepartmentRelation | null
  factory: string | FactoryRelation | null
  project: string | Project | null
}

export interface CrmEmailMessage {
  id: string
  subject: string | null
  sender: string | null
  recipients: string | null
  received_at: string | null
  routing_status: string | null
  routing_method: string | null
  body_preview: string | null
  customer: string | CustomerRelation | null
  department: string | DepartmentRelation | null
  opportunity: string | OpportunityRelation | null
}

/** A customer or program proposed for an email, waiting for a person. It is not filed. */
export interface CrmEmailSuggestion {
  id: string
  subject: string | null
  sender: string | null
  received_at: string | null
  body_preview: string | null
  routing_status: string | null
  method: string | null
  /** The customer and department the email is filed under now. */
  company_id: string | null
  department_id: string | null
  suggested: {
    company: { id: string; name: string | null } | null
    department: { id: string; name: string | null } | null
    program: { id: string; name: string | null } | null
  }
}

export interface CrmMeetingNote {
  id: string
  name: string | null
  date: string | null
  participants: string | null
  summary: string | null
  action_items: string | null
  source: string | null
  fireflies_transcript_id: string | null
  customer: string | CustomerRelation | null
  department: string | DepartmentRelation | null
  contact: string | ContactRelation | null
}

export interface CrmIgnoreRule {
  id: string
  name: string | null
  pattern: string | null
  match_type: string | null
  emails_skipped: number | null
  rule_type?: string | null
}

export interface CrmAiModelConfig {
  id: string
  name: string | null
  email_routing_model: string | null
  fireflies_routing_model: string | null
  transcript_split_model: string | null
  opportunity_summary_model: string | null
}

export interface CrmNote {
  id: string
  title: string | null
  body: string | null
  action_items: string | null
  source: string | null
  fireflies_transcript_id: string | null
  customer: string | CustomerRelation | null
  contact: string | ContactRelation | null
  opportunity: string | OpportunityRelation | null
  department: string | DepartmentRelation | null
}

export interface CrmTask {
  id: string
  title: string | null
  body: string | null
  status: string | null
  due_at: string | null
  customer: string | CustomerRelation | null
  contact: string | ContactRelation | null
  opportunity: string | OpportunityRelation | null
  department: string | DepartmentRelation | null
  assignee: string | AssigneeRelation | null
}

export interface CrmLicensorApprovalThread {
  id: string
  name: string | null
  property_name: string | null
  stage: string | null
  submitted_date: string | null
  response_date: string | null
  due_date: string | null
  licensor_comments: string | null
  opportunity: string | OpportunityRelation | null
}
