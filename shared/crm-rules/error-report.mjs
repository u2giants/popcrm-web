// The one home for what a browser failure report may contain (issue #138). The
// website cleans a report before it leaves the browser; the worker cleans it
// again, because anyone who is signed in can send the worker anything.
//
// Cleaning a clean report changes nothing, so running it twice is safe.
//
// Plain JavaScript with no imports, because host Node runs it without a build.
// Types for the website live beside it in error-report.d.mts.

const MAX_MESSAGE = 200
const MAX_INPUT = 2_000

export const WITHHELD_MESSAGE = '[message withheld]'

/** Remove anything that could identify a person or record, then shorten. */
export function redact(text) {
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
      // A labelled secret, however short.
      .replace(/\b(bearer\s+|(?:token|password|secret|api[_-]?key)\s*[:=]\s*)\S+/gi, '$1[secret]')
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

const DATABASE_CODE = /^(?:[0-9A-Z]{5}|PGRST\w+)$/
// Codes whose text the database server writes itself: connection, resources,
// timeouts, missing tables or functions. PGRST1xx is left out: it repeats the
// request, which can hold search text.
const SERVER_WRITTEN_CODE = /^(?:PGRST[023]\w+|(?:08|53|57|58|XX)\w{3}|42(?!501)\w{3})$/

function cleanMessage(message, code) {
  // Our own database functions raise sentences with an unquoted customer name in
  // them, which no pattern can recognise. The code and area still say what failed.
  if (DATABASE_CODE.test(code) && !SERVER_WRITTEN_CODE.test(code)) return '[database message withheld]'
  return redact(message) || '[no message]'
}

// A name from our own code: one short word that holds no number or secret.
function identifier(value, fallback) {
  return /^[A-Za-z][\w.:-]{0,79}$/.test(value) && redact(value) === value ? value : fallback
}

/** A page address without its query. A part that is not a plain word may be a record. */
function cleanPath(path) {
  return path
    .slice(0, MAX_INPUT)
    .replace(/[?#].*$/s, '')
    .split('/')
    .slice(0, 6)
    .map((part) => (/^[a-z-]{0,30}$/.test(part) ? part : ':id'))
    .join('/')
}

const text = (value) => (typeof value === 'string' ? value : '')

/** Keep only the agreed fields, each cleaned. Accepts anything in any field. */
export function cleanReport({ area, name, code, message, path, commit }) {
  const safeCode = /^(?:\w{1,5}|PGRST\w{1,4}|[A-Za-z_]{1,40})$/.test(text(code)) ? code : ''
  return {
    area: identifier(text(area), 'unknown'),
    name: identifier(text(name), 'Error'),
    ...(safeCode ? { code: safeCode } : {}),
    message: cleanMessage(text(message), text(code)),
    path: cleanPath(text(path)),
    commit: /^[0-9a-f]{7,40}$/i.test(text(commit)) ? commit : null,
  }
}
