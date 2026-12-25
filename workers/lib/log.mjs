// The one way a worker job writes to its log (issue #138): one JSON object per
// line with `level`, `job`, `event` and counts. ESLint refuses `console` in any
// other worker file.
//
// Never pass an address, a subject or a name: use record ids, counts, or the
// domain. Text that came with an error goes through `errorFields`.
import { cleanReport } from '../../shared/crm-rules/error-report.mjs'

let job = 'crm-worker'

/** One process runs one command, so the job is set once, when it starts. */
export function setLogJob(name) {
  job = name
}

// A last guard only. It cannot recognise a name or a subject.
const withoutAddresses = (_key, value) => (typeof value === 'string' ? value.replace(/\S*@\S*/g, '[email]') : value)

/**
 * Every level goes to standard output, so the lines keep their order and one
 * reader sees them all. The level is in the line.
 */
export function log(level, event, fields = {}) {
  console.log(JSON.stringify({ level, job, event, ...fields }, withoutAddresses))
}

/**
 * What may be logged about an error, cleaned by the same rules as a browser report.
 * @returns {{ name: string, code?: string, reason: string }}
 */
export function errorFields(error) {
  const { name, code, message } = cleanReport({
    name: error?.name,
    code: error?.code,
    message: String(error?.message ?? error ?? ''),
  })
  return { name, ...(code ? { code } : {}), reason: message }
}

/** The last line of a run that failed. It replaces Node's own uncleaned error print. */
export function logCrash(error) {
  const at = /workers[\\/][\w./\\-]+:\d+/.exec(error?.stack ?? '')?.[0]
  log('error', 'job_failed', {
    ...errorFields(error),
    ...(error?.cause ? { cause: errorFields(error.cause) } : {}),
    ...(at ? { at } : {}),
  })
}
