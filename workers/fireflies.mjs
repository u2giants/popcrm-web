import { INTERNAL_DOMAIN, domainOf } from '../shared/crm-rules/domains.mjs'
import { chatCompletion, routingModel } from './ai/completion.mjs'
import { recordUnknownDomainsFromAddresses } from './jobs/contact-sync.mjs'
import { updateOpportunitySummary } from './jobs/summarize.mjs'
import { fetchAllRows, must } from './lib/database.mjs'
import { errorFields, log } from './lib/log.mjs'
import { decideMeeting, loadMeetingRule, saveMissingMeetings } from './lib/meeting-rule.mjs'
import { judgeMeeting, rememberedJudgment } from './lib/meeting-relevance.mjs'
import { extractAddresses, normalizeFirefliesWebhookPayload, upstreamFetch } from './lib/worker-foundation.mjs'
import { routeEmail } from './routing/route-email.mjs'

const FIREFLIES_BASE = 'https://api.fireflies.ai/graphql'

// --- Fireflies (HTTP unchanged; persistence -> crm.meeting_note) ---------------
export function isValidFirefliesSignature(ctx, rawBody, signature) {
  return ctx.boundaries.validateSignature(rawBody, signature, ctx.env.FIREFLIES_WEBHOOK_SECRET)
}
async function firefliesQuery(ctx, label, query, variables) {
  const res = await upstreamFetch(ctx, label, FIREFLIES_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ctx.env.FIREFLIES_API_KEY}` },
    body: JSON.stringify({ query, variables }),
  }, { timeoutMs: ctx.settings.upstream.FIREFLIES_FETCH_TIMEOUT_MS, retryTransient: true })
  if (!res.ok) throw new Error(`Fireflies API failed: HTTP ${res.status}`)
  const json = await res.json()
  if (json.errors?.length) throw new Error(`Fireflies GraphQL failed: ${json.errors[0].message}`)
  return json.data
}
async function firefliesTranscript(ctx, meetingId) {
  const query = `
    query GetTranscript($transcriptId: String!) {
      transcript(id: $transcriptId) {
        id title date duration participants organizer_email
        user { email } meeting_attendees { email }
        summary { action_items overview keywords topics_discussed meeting_type }
        sentences { speaker_name text }
        transcript_url audio_url video_url meeting_link
      }
    }
  `
  const t = (await firefliesQuery(ctx, 'Fireflies transcript', query, { transcriptId: meetingId }))?.transcript
  if (!t) throw new Error(`Fireflies transcript not found: ${meetingId}`)
  return t
}
function firefliesParticipants(transcript) {
  const participants = []
  // A participant address is only usable when the worker's own address parser
  // (extractAddresses) reproduces it verbatim: anything else (a bare word with
  // an @ inside, a truncated address, HTML) is skipped, so one malformed value
  // can no longer fail the whole meeting's routing (#68).
  const isParsedAddress = (candidate) => extractAddresses(candidate)[0] === String(candidate).trim().toLowerCase()
  for (const raw of Array.isArray(transcript.participants) ? transcript.participants : []) {
    const text = String(raw)
    const email = text.match(/<([^>]+)>/)?.[1] || (text.includes('@') ? text : '')
    const name = email && text.includes('<') ? text.slice(0, text.indexOf('<')).trim() : text.replace(email, '').trim()
    if (email && isParsedAddress(email) && !participants.some((p) => p.email.toLowerCase() === email.toLowerCase())) participants.push({ name: name || email, email: email.toLowerCase() })
  }
  if (transcript.organizer_email && isParsedAddress(transcript.organizer_email) && !participants.some((p) => p.email.toLowerCase() === transcript.organizer_email.toLowerCase())) {
    participants.push({ name: 'Meeting Organizer', email: transcript.organizer_email.toLowerCase() })
  }
  return participants
}

async function askMeetingJudge(ctx, messages) {
  const model = await routingModel(ctx, 'fireflies_routing_model')
  const content = await chatCompletion(ctx, 'meeting judgment', 'POP CRM Meeting Judgment', model, {
    messages, temperature: 0, response_format: { type: 'json_object' },
  })
  return { content, model }
}

export const transcribed = (meetingId) => ({ event: 'meeting.transcribed', meeting_id: meetingId })

const participantsText = (participants) => participants.map((p) => `${p.name} <${p.email}>`).join(', ')

// The parts of an unsure meeting that a person sees before deciding (#178).
export async function describeMeeting(ctx, meetingId) {
  const data = await firefliesQuery(ctx, 'Fireflies meeting details', `
    query MeetingDetails($transcriptId: String!) {
      transcript(id: $transcriptId) { title date participants organizer_email }
    }`, { transcriptId: meetingId })
  const meeting = data?.transcript
  if (!meeting) throw new Error(`Fireflies transcript not found: ${meetingId}`)
  return {
    title: meeting.title || null,
    date: meeting.date ? new Date(Number(meeting.date) || meeting.date).toISOString() : null,
    participants: participantsText(firefliesParticipants(meeting)),
  }
}

export async function handleFirefliesPayload(ctx, payload) {
  const normalized = normalizeFirefliesWebhookPayload(payload)
  if (normalized.error) return { success: false, errors: [normalized.error] }
  if (normalized.skipped) {
    return { success: true, skipped: normalized.skipped, event: normalized.event }
  }
  const { meetingId } = normalized

  const existing = must(await ctx.crm('meeting_note').select('id').eq('fireflies_transcript_id', meetingId).limit(1))
  if (existing.length) return { success: true, meetingId, noteIds: [existing[0].id], skipped: 'duplicate' }

  // Always from Fireflies: a V1 delivery's own copy does not say who recorded it.
  const rule = await loadMeetingRule(ctx.sb)
  const transcript = await firefliesTranscript(ctx, meetingId)
  const { allowed, reason } = decideMeeting(transcript, rule)
  if (!allowed) {
    log('info', 'fireflies_meeting_refused', { meetingId, reason })
    return { success: true, meetingId, skipped: 'not_allowed', reason }
  }
  // If this fails, nothing is imported and the saved delivery is tried again.
  const judgment = await rememberedJudgment({
    supabase: ctx.sb, meetingId, judge: () => judgeMeeting(transcript, (messages) => askMeetingJudge(ctx, messages)),
  })
  if (judgment.verdict !== 'keep') {
    log('info', 'fireflies_meeting_not_kept', { meetingId, verdict: judgment.verdict, reason: judgment.reason })
    return { success: true, meetingId, skipped: judgment.verdict, reason: judgment.reason }
  }
  const participants = firefliesParticipants(transcript)
  const participantText = participantsText(participants)
  const summary = transcript.summary || {}
  const actionItems = Array.isArray(summary.action_items) ? summary.action_items.join('\n') : (summary.action_items || '')
  const route = await routeEmail(ctx, {
    subject: transcript.title || '',
    bodyText: [summary.overview || '', actionItems, (summary.keywords || []).join(' ')].join(' '),
    addresses: participants.map((p) => p.email),
    task: 'fireflies_routing_model',
  })
  const displayNameByDomain = new Map()
  for (const participant of participants) {
    const domain = domainOf(participant.email)
    if (domain && participant.name && !displayNameByDomain.has(domain)) displayNameByDomain.set(domain, participant.name)
  }
  await recordUnknownDomainsFromAddresses(ctx, participants.map((p) => p.email), transcript.title || null, displayNameByDomain)

  // Matched contacts (no shared meeting_note_attendee table yet -> kept in metadata).
  let contact = null
  const matchedContacts = []
  for (const p of participants) {
    const rows = must(await ctx.core('contact').select('id,email').eq('email', p.email).limit(1))
    if (rows[0]) {
      matchedContacts.push({ id: rows[0].id, name: p.name })
      if (!contact && !p.email.endsWith(`@${INTERNAL_DOMAIN}`)) contact = rows[0].id
    }
  }

  const dateValue = transcript.date ? new Date(Number(transcript.date) || transcript.date).toISOString() : new Date().toISOString()
  // Two webhook deliveries processed together can both pass the read-only
  // pre-check above, and this write is the one that guarantees a single note
  // (#68). The conflict target is (external_source, external_id): the unique
  // index on fireflies_transcript_id is partial, and Postgres refuses it as an
  // ON CONFLICT target (#129). With ignoreDuplicates, PostgREST returns only
  // the rows it inserted, so an empty result means the note already exists.
  const written = await ctx.crm('meeting_note').upsert({
    title: transcript.title || `Meeting - ${dateValue.slice(0, 10)}`,
    meeting_at: dateValue,
    participants: participantText,
    body: summary.overview || '',
    action_items: actionItems,
    source: 'FIREFLIES_AUTO_IMPORT',
    fireflies_transcript_id: meetingId,
    company_id: route.retailer || null,
    department_id: route.department || null,
    opportunity_id: route.opportunity || null,
    contact_id: contact,
    external_id: meetingId,
    external_source: 'fireflies',
    metadata: { attendees: matchedContacts },
  }, { onConflict: 'external_source,external_id', ignoreDuplicates: true }).select('id')
  // Most older notes have a different external_id, so for those the transcript
  // index reports the duplicate as an error instead.
  const transcriptExists = written.error?.code === '23505'
    && written.error.message.includes('crm_meeting_note_fireflies_transcript_uidx')
  const inserted = transcriptExists ? [] : must(written)
  if (!inserted.length) {
    const winner = must(await ctx.crm('meeting_note').select('id').eq('fireflies_transcript_id', meetingId).limit(1))
    return { success: true, meetingId, noteIds: winner.map((r) => r.id), skipped: 'duplicate' }
  }
  const note = inserted[0]

  if (route.opportunity) await updateOpportunitySummary(ctx, route.opportunity)

  return { success: true, meetingId, noteIds: [note.id], actionItemsCount: Array.isArray(summary.action_items) ? summary.action_items.length : 0 }
}

// --- Fireflies saved deliveries (#68, #129) ------------------------------------
// Every webhook is saved in crm.fireflies_retry (shared-db 20261223010103,
// worker-private) before it is answered 202, and the row is deleted once the
// meeting is in the CRM. A crash or restart in between leaves the row for a
// later timer run. One row per meeting_id: a redelivery refreshes payload and
// updated_at and keeps the attempt count.
const FIREFLIES_RETRY_LAST_ERROR_MAX = 500
const FIREFLIES_RETRY_BATCH = 10
// How long a row waits after its last try, by number of retries so far (#134).
// The first is for a row nobody has retried yet: the service may still be
// processing it (#129). Every later count waits as long as the last one.
const FIREFLIES_RETRY_DELAY_MINUTES = [10, 5, 10, 20, 30]
// From this many failed retries on, every run reports the row as an error.
const FIREFLIES_RETRY_REPORT_ATTEMPTS = 20
// Fireflies resends after a 503 but not after its own 30-second response
// timeout, so a hanging save must turn into a 503 well before that.
const FIREFLIES_SAVE_TIMEOUT_MS = 10_000

function retryErrorMessage(error) {
  const message = error?.message ? String(error.message) : String(error || 'unknown error')
  return message.slice(0, FIREFLIES_RETRY_LAST_ERROR_MAX)
}

export async function saveFirefliesDelivery(ctx, meetingId, payload) {
  try {
    must(await ctx.crm('fireflies_retry').upsert({
      meeting_id: meetingId,
      payload,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'meeting_id' }).abortSignal(AbortSignal.timeout(FIREFLIES_SAVE_TIMEOUT_MS)))
  } catch (error) {
    throw Object.assign(new Error(retryErrorMessage(error), { cause: error }), { code: 'fireflies_save_failed', meetingId })
  }
}

export async function processSavedFirefliesDelivery(ctx, meetingId, payload, handle) {
  try {
    const result = await handle(payload)
    if (!result?.success) throw new Error(result?.errors?.join('; ') || 'processing failed')
  } catch (error) {
    try {
      must(await ctx.crm('fireflies_retry').update({ last_error: retryErrorMessage(error) }).eq('meeting_id', meetingId))
    } catch (recordError) {
      log('warn', 'fireflies_failure_reason_not_recorded', { meetingId, ...errorFields(recordError) })
    }
    throw error
  }
  try {
    must(await ctx.crm('fireflies_retry').delete().eq('meeting_id', meetingId))
  } catch (error) {
    // The meeting is stored; a later timer run finds it and removes the row.
    log('warn', 'fireflies_saved_copy_not_removed', { meetingId, ...errorFields(error) })
  }
}

/**
 * The webhook's processFireflies. Resolves once the delivery is saved, so the
 * caller may answer 202; rejects when it could not be saved (answered 503).
 * `finished` settles when the meeting is processed.
 */
export async function receiveFirefliesDelivery(ctx, payload, { handle = (p) => handleFirefliesPayload(ctx, p) } = {}) {
  const { meetingId } = normalizeFirefliesWebhookPayload(payload)
  await saveFirefliesDelivery(ctx, meetingId, payload)
  return { finished: processSavedFirefliesDelivery(ctx, meetingId, payload, handle) }
}

const firefliesRetryAttempts = (row) => Number(row.attempts || 0)

function firefliesRetryDue(row, now) {
  const last = FIREFLIES_RETRY_DELAY_MINUTES.length - 1
  const delayMs = FIREFLIES_RETRY_DELAY_MINUTES[Math.min(firefliesRetryAttempts(row), last)] * 60_000
  return !(Date.parse(row.updated_at) > now - delayMs)
}

// Drains saved Fireflies deliveries at the start of a timer run: at most
// `limit` due rows, the longest untried first. A retried meeting that succeeds
// (or lands as a duplicate of a redelivery) is deleted; a failure stays with
// attempts+1 and last_error, goes to the back of the queue and is never given
// up, so it stays visible without failing the host command or blocking another.
export async function drainFirefliesRetries(ctx, { limit = FIREFLIES_RETRY_BATCH, now = Date.now() } = {}) {
  // Without an API key a V2 retry (no inline transcript) can only fail again.
  if (!ctx.env.FIREFLIES_API_KEY?.trim()) return { drained: 0, recovered: 0, requeued: 0 }
  const startedAt = Date.now()
  // The whole queue, without the payloads: they can be large.
  const saved = await fetchAllRows(() => ctx.crm('fireflies_retry').select('meeting_id,attempts,updated_at'), { keyColumn: 'meeting_id' })
  const stuck = saved.filter((row) => firefliesRetryAttempts(row) >= FIREFLIES_RETRY_REPORT_ATTEMPTS)
  if (stuck.length) {
    log('error', 'fireflies_retry_keeps_failing', {
      count: stuck.length,
      meetingIds: stuck.map((row) => row.meeting_id),
      message: `${stuck.length} Fireflies meetings are still not saved after ${FIREFLIES_RETRY_REPORT_ATTEMPTS} or more tries`,
    })
  }
  const rows = saved
    .filter((row) => firefliesRetryDue(row, now))
    .sort((a, b) => (Date.parse(a.updated_at) || 0) - (Date.parse(b.updated_at) || 0))
    .slice(0, limit)
  let recovered = 0
  let requeued = 0
  for (const row of rows) {
    const attempt = {
      attempts: firefliesRetryAttempts(row) + 1,
      updated_at: new Date(now + Date.now() - startedAt).toISOString(),
    }
    // Before the try, so that one that kills the job still loses its turn.
    await recordFirefliesRetry(ctx, row, attempt)
    try {
      const { payload } = must(await ctx.crm('fireflies_retry').select('payload').eq('meeting_id', row.meeting_id).single())
      const result = await handleFirefliesPayload(ctx, payload)
      if (result?.success) {
        must(await ctx.crm('fireflies_retry').delete().eq('meeting_id', row.meeting_id))
        recovered += 1
      } else {
        requeued += 1
        await recordFirefliesRetry(ctx, row, { ...attempt, last_error: retryErrorMessage(result?.errors?.join('; ') || 'processing failed') })
      }
    } catch (error) {
      requeued += 1
      await recordFirefliesRetry(ctx, row, { ...attempt, last_error: retryErrorMessage(error) })
    }
  }
  if (rows.length) {
    log('info', 'fireflies_retry_drain', {
      recovered, requeued, message: `fireflies retry drain: ${recovered} recovered, ${requeued} requeued`,
    })
  }
  return { drained: rows.length, recovered, requeued }
}

// Imports one meeting by its Fireflies id, for a delivery that never arrived.
// Safe to repeat, because a meeting that is already in the CRM is left alone.
export async function firefliesImport(ctx, meetingId) {
  if (!meetingId?.trim()) throw new Error('fireflies-import needs one Fireflies meeting id')
  const result = await handleFirefliesPayload(ctx, transcribed(meetingId))
  if (!result.success) throw new Error(`fireflies-import failed: ${result.errors.join('; ')}`)
  if (result.skipped && result.skipped !== 'duplicate') throw new Error(`fireflies-import refused: ${result.reason}`)
  log('info', 'fireflies_import_done', { meetingId: result.meetingId, alreadySaved: result.skipped === 'duplicate' })
}

// Fireflies sends only the connected account's meetings (#178). This saves the
// allowed ones it did not send, for the drains of the next timer runs.
export async function findMissingMeetings(ctx, { now = Date.now() } = {}) {
  const { listed, toSave, overdue, refused } = await saveMissingMeetings({
    supabase: ctx.sb, query: (query, variables) => firefliesQuery(ctx, 'Fireflies meeting list', query, variables), now,
  })
  log('info', 'fireflies_meeting_search', {
    listed, saved: toSave.length, notListed: refused.not_listed, ownerUnknown: refused.owner_unknown,
    message: `fireflies meeting search: ${toSave.length} missing of ${listed} listed`,
  })
  if (overdue.length) {
    log('error', 'fireflies_meetings_missing', {
      count: overdue.length, meetingIds: overdue,
      message: `${overdue.length} Fireflies meetings older than a day are not in the CRM`,
    })
  }
}

async function recordFirefliesRetry(ctx, row, patch) {
  try {
    must(await ctx.crm('fireflies_retry').update(patch).eq('meeting_id', row.meeting_id))
  } catch (error) {
    log('warn', 'fireflies_requeue_failed', { meetingId: row.meeting_id, ...errorFields(error) })
  }
}
