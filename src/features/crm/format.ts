// Display formatting helpers shared across CRM screens.
import { label as generalLabel } from '@/lib/format'

export { formatDate, formatDateTime, parseDateParts } from '@/lib/format'

// Overrides for values whose generic snake→title conversion is wrong or ugly.
const LABEL_OVERRIDES: Record<string, string> = {
  AI: 'AI',
  DETERMINISTIC: 'Rule match',
  COMPANY_ONLY: 'Company only',
  COMPANY_DEPT: 'Company + dept',
  COMPANY_EMAIL_NO_COMPANY: 'Company (no match)',
  CUSTOMER_EMAIL_NO_COMPANY: 'Unmatched sender',
  IN_PROGRESS: 'In progress',
  TODO: 'To do',
  // Customer status / chain — match the imported legacy choice labels.
  UNASSIGNED: 'New Company',
  OFF_PRICE: 'Off-Price',
  ECOM: 'eCom',
  GROCERY_DRUG: 'Grocery/Drug',
  // Global contact titles are stored and shown as written (acronyms stay
  // upper case); generic title-casing would mangle them.
  SVP: 'SVP',
  GVP: 'GVP',
  VP: 'VP',
  GMM: 'GMM',
  DMM: 'DMM',
  BUYER: 'BUYER',
  'ASSOCIATE BUYER': 'ASSOCIATE BUYER',
  'ASSISTANT BUYER': 'ASSISTANT BUYER',
}

// Keep CRM labels consistent with the stored choices.
export function label(value: string | null | undefined) {
  return (value && LABEL_OVERRIDES[value]) || generalLabel(value)
}

// Short human label for customer/vendor pickers and relation rendering:
// the curated display_name when present, else the full (legal/ERP) name.
export function customerLabel(row: { name?: string | null; display_name?: string | null }) {
  return row.display_name?.trim() || row.name || ''
}

// Resolve the display name of a legacy relation that may be expanded or an id.
// Prefers the hub display_name (customers/vendors) over the full name; handles
// named records (name/title) and user records (first/last/email).
export function relatedName(
  value:
    | string
    | {
        display_name?: string | null
        name?: string | null
        title?: string | null
        first_name?: string | null
        last_name?: string | null
        email?: string | null
      }
    | null
    | undefined,
) {
  if (!value) return '—'
  if (typeof value === 'string') return '—'
  if (value.display_name) return value.display_name
  if (value.name) return value.name
  if (value.title) return value.title
  const full = [value.first_name, value.last_name].filter(Boolean).join(' ')
  if (full) return full
  return value.email || '—'
}

// Resolve the id of a relation that may be expanded or an id string.
export function idOf(value: string | { id?: string } | null | undefined) {
  if (!value) return ''
  return typeof value === 'string' ? value : value.id || ''
}

export function textOf(...values: unknown[]) {
  return values.filter(Boolean).join(' ').toLowerCase()
}

// Money for estimate tiles, one shared rule (#55): the value is rounded to
// the precision each band displays BEFORE the unit is chosen, so 999,600
// rounds to 1,000k and reads "$1.00M" — the per-screen copies this replaced
// chose "k" first and printed "$1000k". Missing or unparsable values read as
// an em dash, like the date helpers.
export function formatAmount(val: string | number | null | undefined): string {
  if (val == null || val === '') return '—'
  const n = typeof val === 'string' ? parseFloat(val.replace(/[^0-9.-]/g, '')) : Number(val)
  if (!isFinite(n)) return '—'
  // The k band shows whole thousands: round to that precision, then let the
  // rounded value pick the band (so 1,500 -> "$2k", 999,499 -> "$999k").
  const roundedK = Math.round(n / 1_000) * 1_000
  if (roundedK >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`
  if (roundedK >= 1_000) return `$${(roundedK / 1_000).toFixed(0)}k`
  return `$${Math.round(n).toFixed(0)}`
}
