// Receives cleaned failure reports from the website (issue #138) and writes one
// structured log line for each.
//
// This runs in the same process as the Fireflies webhook, so a flood must stay
// cheap: a report body is small, few sign-ins are checked at once, and refused
// reports are not logged.
import { cleanReport } from '../../shared/crm-rules/error-report.mjs'
import { log } from './log.mjs'
import { authorizeCrmUser } from './worker-foundation.mjs'

export const CLIENT_ERROR_MAX_BODY_BYTES = 8_192

const MAX_PER_PERSON_PER_MINUTE = 60
const MAX_SIGN_IN_CHECKS = 5
const SIGN_IN_TIMEOUT_MS = 10_000

export function createClientErrorReceiver({
  verifyToken,
  loadProfile,
  workerCommit,
  log: write = log,
  now = Date.now,
  timeoutMs = SIGN_IN_TIMEOUT_MS,
}) {
  let checking = 0
  // Counts for the current minute only. It holds verified CRM users, so it
  // cannot outgrow the staff list.
  let minute = { number: -1, perPerson: new Map(), failureLogged: false }

  function currentMinute() {
    const number = Math.floor(now() / 60_000)
    if (number !== minute.number) minute = { number, perPerson: new Map(), failureLogged: false }
    return minute
  }

  /** @returns {ReturnType<typeof authorizeCrmUser>} */
  async function checkAccess(token) {
    checking += 1
    // A check that hangs keeps its place until it really ends, so unanswered
    // checks cannot pile up behind the timeout.
    const work = authorizeCrmUser(token, { verifyToken, loadProfile }).finally(() => { checking -= 1 })
    let timer
    const timeout = new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('sign-in check timed out'), { name: 'TimeoutError' })), timeoutMs)
    })
    try {
      return await Promise.race([work, timeout])
    } finally {
      clearTimeout(timer)
    }
  }

  /** Returns the HTTP status to answer with. */
  return async function receive({ authorization, body }) {
    const token = /^Bearer (\S+)$/.exec(authorization || '')?.[1]
    if (!token) return 401
    if (body === null || typeof body !== 'object' || typeof body.area !== 'string' || typeof body.message !== 'string') return 400
    if (checking >= MAX_SIGN_IN_CHECKS) return 429

    /** @type {Awaited<ReturnType<typeof authorizeCrmUser>>} */
    let access
    try {
      access = await checkAccess(token)
    } catch (error) {
      const window = currentMinute()
      if (!window.failureLogged) {
        window.failureLogged = true
        const name = typeof error?.name === 'string' ? error.name : 'Error'
        write('warn', 'client_error_not_checked', { name })
      }
      return 503
    }
    if (access.status !== 200) return access.status

    const { perPerson } = currentMinute()
    const count = perPerson.get(access.profileId) ?? 0
    if (count >= MAX_PER_PERSON_PER_MINUTE) return 429
    perPerson.set(access.profileId, count + 1)

    // The person comes from the verified sign-in, never from the report. `commit`
    // in the report is the website's version; `workerCommit` is this program's.
    write('error', 'client_error', { profileId: access.profileId, workerCommit, ...cleanReport(body) })
    return 204
  }
}
