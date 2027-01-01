import { centralModelRoutes, chatCompletion, routingModel } from '../ai/completion.mjs'
import { QUOTED_EMAIL_RULE } from '../ai/prompts.mjs'
import { bareModelId, endpointChain } from '../lib/ai-route.mjs'
import { fetchAllRows, must } from '../lib/database.mjs'
import { errorFields, log } from '../lib/log.mjs'
import { anthropicBatchClient, openAiBatchClient, runSummaryBatchCycle } from '../lib/summary-batch.mjs'

/** @typedef {import('../runtime.mjs').WorkerRuntime} WorkerRuntime */

const SUMMARY_SYSTEM_PROMPT = ['Summarize this CRM opportunity for a customer manager.', 'Return strict JSON with: summary, nextStep, risk, status, people, actionItems, blockers, decisions, timeline, updatedAt.', 'Preserve active facts from the email history. Keep summary human-readable and concise.', QUOTED_EMAIL_RULE].join(' ')

/** @param {WorkerRuntime} ctx */
async function buildSummaryRequest(ctx, opportunityId) {
  if (!opportunityId) return null
  const [opportunity] = must(await ctx.crm('opportunity').select('id,name,stage,company_id,department_id,production_po_number,sales_order_number,project_id').eq('id', opportunityId).limit(1))
  if (!opportunity) return null
  const emails = must(await ctx.crm('email_message').select('subject,sender,received_at,body_preview,routing_method').eq('opportunity_id', opportunityId).order('received_at', { ascending: false }).limit(60))
  if (!emails.length) return null
  return {
    messages: [
      { role: 'system', content: SUMMARY_SYSTEM_PROMPT },
      { role: 'user', content: JSON.stringify({ opportunity, quotedEmails: emails }) },
    ],
    responseFormat: { type: 'json_object' },
  }
}

// Writes a summary. `summarizedAt` is when the inputs were read (a batch's
// submit time), so an email that arrived later still marks the program due.
// A batch result older than the stored summary is dropped.
/** @param {WorkerRuntime} ctx */
async function writeOpportunitySummary(ctx, opportunityId, content, summarizedAt = Date.now()) {
  if (!content) throw new Error('opportunity summary returned no content')
  const [current] = must(await ctx.crm('opportunity').select('id,ai_state').eq('id', opportunityId).limit(1))
  if (!current) return false
  const stored = summaryTimestampOf(current)
  if (stored !== null && stored >= summarizedAt) return false
  let parsed
  try { parsed = JSON.parse(String(content).replace(/^```(?:json)?\s*|\s*```$/g, '')) } catch { parsed = { summary: content } }
  must(await ctx.crm('opportunity').update({ ai_summary: parsed.summary || content, ai_state: JSON.stringify({ ...parsed, updatedAt: new Date(summarizedAt).toISOString() }) }).eq('id', opportunityId))
  return true
}

/** @param {WorkerRuntime} ctx */
async function summarizeOpportunity(ctx, opportunityId) {
  const request = await buildSummaryRequest(ctx, opportunityId)
  if (!request) return false
  const model = await routingModel(ctx, 'opportunity_summary_model')
  const startedAt = Date.now()
  const content = await chatCompletion(ctx, 'opportunity summary', 'POP CRM Opportunity Summary', model, {
    messages: request.messages,
    temperature: 0.2,
    response_format: request.responseFormat,
  })
  return writeOpportunitySummary(ctx, opportunityId, content, startedAt)
}

// Batch client for the summary model's direct provider, or null when the
// model's central route is not a direct OpenAI/Anthropic account (batches
// never go to Straitly) or SUMMARY_MODE=live.
/** @param {WorkerRuntime} ctx */
async function summaryBatchClient(ctx, model) {
  if (String(ctx.env.SUMMARY_MODE || 'batch').trim().toLowerCase() === 'live') return null
  const routes = await centralModelRoutes(ctx)
  const endpoint = endpointChain(model, routes, ctx.env)[0]
  const sharedKey = async (id) => (ctx.ai.config ? await ctx.ai.config.getKey(id).catch(() => null) : null)
  if (endpoint === 'openai-direct') {
    const key = (await sharedKey('openai')) || ctx.env.OPENAI_API_KEY
    return key ? openAiBatchClient({ key, fetchImpl: ctx.boundaries.fetch }) : null
  }
  if (endpoint === 'anthropic-direct') {
    const key = (await sharedKey('anthropic')) || ctx.env.ANTHROPIC_API_KEY
    return key ? anthropicBatchClient({ key, fetchImpl: ctx.boundaries.fetch }) : null
  }
  return null
}

/** @param {WorkerRuntime} ctx */
export async function updateOpportunitySummary(ctx, opportunityId) {
  // Batch mode: the summarize job picks the program up as due (its newest
  // email is now later than its summary) and refreshes it in the next batch.
  if (String(ctx.env.SUMMARY_MODE || 'batch').trim().toLowerCase() !== 'live') return
  try { await summarizeOpportunity(ctx, opportunityId) } catch (error) { log('warn', 'summary_skipped', { opportunityId, ...errorFields(error) }) }
}

// The stored summary timestamp is the updatedAt written inside ai_state by
// summarizeOpportunity — no dedicated column exists yet (OPEN on #65: a
// shared-db summary-timestamp column is the eventual home).
function summaryTimestampOf(opportunity) {
  if (!opportunity?.ai_state) return null
  try {
    const at = Date.parse(JSON.parse(opportunity.ai_state)?.updatedAt)
    return Number.isNaN(at) ? null : at
  } catch {
    return null
  }
}

/** @param {WorkerRuntime} ctx */
export async function summarize(ctx) {
  const emailRows = await fetchAllRows(() => ctx.crm('email_message').select('id,opportunity_id,received_at').not('opportunity_id', 'is', null))
  const newestEmailAt = new Map()
  for (const row of emailRows) {
    if (!row.opportunity_id) continue
    const parsed = Date.parse(row.received_at || '')
    const at = Number.isNaN(parsed) ? 0 : parsed
    newestEmailAt.set(row.opportunity_id, Math.max(newestEmailAt.get(row.opportunity_id) ?? at, at))
  }
  const opportunities = await fetchAllRows(() => ctx.crm('opportunity').select('id,ai_state,updated_at'))
  const due = []
  for (const opportunity of opportunities) {
    const newestEmail = newestEmailAt.get(opportunity.id)
    // No email at all: nothing to refresh.
    if (newestEmail === undefined) continue
    // Only programs whose newest email is later than the stored summary
    // timestamp are refreshed; unchanged programs are skipped.
    const summarizedAt = summaryTimestampOf(opportunity)
    if (summarizedAt !== null && newestEmail <= summarizedAt) continue
    due.push(opportunity)
  }
  // Until a summary-timestamp column exists, due programs run
  // least-recently-updated first: a run capped at its systemd time limit
  // advances through the backlog instead of refreshing the same head every
  // time (summarizing bumps updated_at, so refreshed programs move to the
  // back of the queue on their own).
  const updatedTime = (opportunity) => {
    const parsed = Date.parse(opportunity.updated_at || '')
    return Number.isNaN(parsed) ? 0 : parsed
  }
  due.sort((a, b) => updatedTime(a) - updatedTime(b))
  const model = await routingModel(ctx, 'opportunity_summary_model')
  const client = await summaryBatchClient(ctx, model)
  if (client) {
    const bareModel = bareModelId(model)
    const isGpt = bareModel.includes('gpt-5') || bareModel.includes('gpt-6')
    const effort = String(ctx.env.OPENAI_REASONING_EFFORT || 'medium').trim().toLowerCase()
    const result = await runSummaryBatchCycle({
      client,
      model: bareModel,
      pending: due.map(({ id }) => id),
      buildRequest: (id) => buildSummaryRequest(ctx, id),
      applyResult: (id, content, submittedAt) => writeOpportunitySummary(ctx, id, content, submittedAt),
      extraBody: client.provider === 'openai-direct' && isGpt ? { reasoning_effort: effort } : {},
    })
    log('info', 'summarize-batch', { provider: client.provider, model: bareModel, due: due.length, ...result })
    return
  }
  let updated = 0
  let failed = 0
  for (const { id } of due) {
    try {
      if (await summarizeOpportunity(ctx, id)) updated += 1
    } catch (error) {
      failed += 1
      log('warn', 'summary_failed', { opportunityId: id, ...errorFields(error) })
    }
  }
  log('info', 'summarize_done', {
    refreshed: updated, due: due.length, failed,
    message: `summarize: ${updated}/${due.length} opportunities refreshed${failed ? `, ${failed} failed` : ''}`,
  })
  if (failed) throw new Error(`summarize: ${failed}/${due.length} opportunities failed`)
}
