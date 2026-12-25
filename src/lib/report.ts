// Tells the people who maintain the CRM that something broke (issue #138).
//
// Privacy boundary. A report carries only: area, error name, code, a shortened
// and cleaned message, the page path and the build commit. Never form contents,
// search text, tokens or record names. The receiver adds the person's profile
// id from the verified sign-in, so a browser cannot claim to be someone else.
//
// Reporting never shows anything to staff and never throws. A report that
// cannot be delivered is dropped.
import { MutationCache, QueryCache, type QueryKey } from '@tanstack/react-query'
import { readBuildLabel } from '@/components/app/buildLabel'

/**
 * Where reports go. Null means nobody receives them yet: nothing is sent, kept
 * or logged. Set it only once the receiving route is live (issue #138, step 3).
 */
export const CLIENT_ERROR_URL: string | null = null

const MAX_REPORTS_PER_PAGE_LOAD = 10
const MAX_MESSAGE = 200
const MAX_INPUT = 2_000
const KEPT_REPORT_KEY = 'popcrm_kept_error_report'

/**
 * An error whose text names a customer, contact or other record. Staff still see
 * the text; a report leaves it out. Throw this instead of Error in that case,
 * because no pattern can recognise an ordinary name. The code of its `cause` is
 * still reported.
 */
export class PrivateMessageError extends Error {
  name = 'PrivateMessageError'
}

interface ReportingOptions {
  url: string | null
  /** The signed-in person's access token, or null when signed out. */
  getToken: () => Promise<string | null>
}

/** Remove anything that could identify a person or record, then shorten. */
export function redact(text: string): string {
  return (
    text
      .slice(0, MAX_INPUT)
      // Quoted text first: it may hold spaces, so later rules would miss parts.
      // A quote that never closes hides the rest. An apostrophe inside a word
      // is not a quote.
      .replace(/"[^"]*(?:"|$)|`[^`]*(?:`|$)|“[^”]*(?:”|$)|«[^»]*(?:»|$)/g, '[text]')
      .replace(/(?<!\w)['‘].*?(?:['’](?!\w)|$)/gs, '[text]')
      // Postgres "Key (email)=(value)".
      .replace(/=\s*\([^)]*(?:\)|$)/g, '=[text]')
      .replace(/\S*@\S*/g, '[email]')
      // Address queries and fragments can hold search text or tokens.
      .replace(/(\bhttps?:\/\/[^\s?#]*)[?#]\S*/gi, '$1')
      // Record ids, tokens and other long mixed strings.
      .replace(/\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi, '[id]')
      .replace(/[\w.+=-]{24,}/g, (word) => (/\d/.test(word) ? '[id]' : word))
      // Phone, order and account numbers, with or without separators.
      .replace(/\+?\d(?:[\s().-]*\d){4,}/g, '[number]')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_MESSAGE)
  )
}

function field(value: unknown, key: string): string {
  if (value === null || typeof value !== 'object') return ''
  const found = (value as Record<string, unknown>)[key]
  return typeof found === 'string' ? found : ''
}

const DATABASE_CODE = /^(?:[0-9A-Z]{5}|PGRST\w+)$/
// Codes whose text the database server writes itself: connection, resources,
// timeouts, missing tables or functions. PGRST1xx is left out: it repeats the
// request, which can hold search text.
const SERVER_WRITTEN_CODE = /^(?:PGRST[023]\w+|(?:08|53|57|58|XX)\w{3}|42(?!501)\w{3})$/

function messageOf(error: unknown, code: string): string {
  if (error instanceof PrivateMessageError) return '[message withheld]'
  // Our own database functions raise sentences with an unquoted customer name in
  // them, which no pattern can recognise. The code and area still say what failed.
  if (DATABASE_CODE.test(code) && !SERVER_WRITTEN_CODE.test(code)) return '[database message withheld]'
  return redact(typeof error === 'string' ? error : field(error, 'message')) || '[no message]'
}

function identifier(value: string, fallback: string): string {
  return /^[A-Za-z][\w.:-]{0,79}$/.test(value) ? value : fallback
}

/** The page address without its query. A part that is not a plain word may be a record. */
function pagePath(): string {
  return window.location.pathname
    .split('/')
    .slice(0, 6)
    .map((part) => (/^[a-z-]{0,30}$/.test(part) ? part : ':id'))
    .join('/')
}

function describe(area: string, error: unknown) {
  const code = field(error instanceof PrivateMessageError ? error.cause : error, 'code')
  return {
    area: identifier(area, 'unknown'),
    name: identifier(field(error, 'name'), 'Error'),
    ...(/^\w{1,40}$/.test(code) ? { code } : {}),
    message: messageOf(error, code),
  }
}

function createReporter(url: string, getToken: ReportingOptions['getToken']) {
  // One failure often passes through several hooks as the same object.
  const seenErrors = new WeakSet<object>()
  const seenReports = new Set<string>()

  async function post(report: string, token: string) {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: report,
      credentials: 'omit',
      keepalive: true,
      signal: AbortSignal.timeout(10_000),
    })
  }

  async function deliver(report: string) {
    try {
      const token = await getToken()
      if (token) await post(report, token)
      // Signed out: keep only the latest, already cleaned, for after sign-in.
      else sessionStorage.setItem(KEPT_REPORT_KEY, report)
    } catch {
      // Dropped on purpose: reporting must never cause a failure of its own.
    }
  }

  return {
    report(area: string, error: unknown) {
      if (seenReports.size >= MAX_REPORTS_PER_PAGE_LOAD) return
      if (error !== null && typeof error === 'object') {
        if (seenErrors.has(error)) return
        seenErrors.add(error)
      }
      const failure = describe(area, error)
      const key = JSON.stringify(failure)
      if (seenReports.has(key)) return
      seenReports.add(key)
      void deliver(JSON.stringify({ ...failure, path: pagePath(), commit: readBuildLabel()?.commit ?? null }))
    },
    async sendKept() {
      try {
        const report = sessionStorage.getItem(KEPT_REPORT_KEY)
        if (!report) return
        const token = await getToken()
        if (!token) return
        sessionStorage.removeItem(KEPT_REPORT_KEY)
        await post(report, token)
      } catch {
        // Dropped on purpose, as above.
      }
    },
  }
}

let reporter: ReturnType<typeof createReporter> | null = null

/** Switch reporting on for this page load. Without a receiver it stays off. */
export function startReporting({ url, getToken }: ReportingOptions) {
  reporter = url ? createReporter(url, getToken) : null
}

/** Report one failure. Safe to call from anywhere with anything. */
export function reportError(area: string, error: unknown) {
  try {
    reporter?.report(area, error)
  } catch {
    // An error object can throw while being read. Never pass that on.
  }
}

/** Call after sign-in: sends the last failure from while the person was signed out. */
export function sendKeptReport() {
  void reporter?.sendKept()
}

// The shared hooks below see a failure before the screen that handles it. Wait
// one turn, so the screen's own logError names the area and this adds nothing.
function reportIfUnnamed(area: string, error: unknown) {
  if (reporter) setTimeout(() => reportError(area, error), 0)
}

function queryArea(key: QueryKey): string {
  // Only the fixed name. Later parts of a key hold ids, addresses or search text.
  const name = key[0] === 'crm' ? key[1] : key[0]
  return typeof name === 'string' ? `query.${name}` : 'query'
}

export function createReportingCaches() {
  return {
    queryCache: new QueryCache({ onError: (error, query) => reportIfUnnamed(queryArea(query.queryKey), error) }),
    mutationCache: new MutationCache({ onError: (error) => reportIfUnnamed('mutation', error) }),
  }
}

/** Options for createRoot. */
export const reactErrorHandlers = {
  // Setting this replaces React's own console message, so write one here.
  onUncaughtError(error: unknown) {
    console.error('[react.uncaught]', error)
    reportIfUnnamed('react.uncaught', error)
  },
  // ErrorBoundary already writes these to the console.
  onCaughtError(error: unknown) {
    reportIfUnnamed('react.caught', error)
  },
}

/** Failures nothing else handles: event handlers and forgotten promises. */
export function reportUnhandledErrors(target: Window) {
  target.addEventListener('error', (event) => {
    // No error object means a cross-site script or a harmless browser notice.
    if (event.error) reportIfUnnamed('window', event.error)
  })
  target.addEventListener('unhandledrejection', (event) => reportIfUnnamed('promise', event.reason))
}
