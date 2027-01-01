import { chatCompletion, routingModel } from './ai/completion.mjs'
import { QUOTED_EMAIL_RULE } from './ai/prompts.mjs'
import { must } from './lib/database.mjs'

/** @typedef {import('./runtime.mjs').WorkerRuntime} WorkerRuntime */

/** @param {WorkerRuntime} ctx */
export async function chatOpportunity(ctx, opportunityId, question) {
  if (!opportunityId || !question) return ''
  const [opportunity] = must(await ctx.crm('opportunity').select('id,name,stage,ai_summary,ai_state,company_id,department_id,project_id,production_po_number,sales_order_number').eq('id', opportunityId).limit(1))
  if (!opportunity) return ''
  // Resolve display names (cross-schema, so fetched separately).
  const [company] = opportunity.company_id ? must(await ctx.core('customer').select('name').eq('id', opportunity.company_id).limit(1)) : [null]
  const [department] = opportunity.department_id ? must(await ctx.crm('department').select('name').eq('id', opportunity.department_id).limit(1)) : [null]
  const context = { ...opportunity, retailer_name: company?.name || null, department_name: department?.name || null }
  const [emails, notes, tasks] = await Promise.all([
    ctx.crm('email_message').select('subject,sender,received_at,body_preview,routing_method').eq('opportunity_id', opportunityId).order('received_at', { ascending: false }).limit(40).then(must),
    ctx.crm('note').select('title,body,action_items,source').eq('opportunity_id', opportunityId).order('created_at', { ascending: false }).limit(25).then(must),
    ctx.crm('task').select('title,body,status,due_at').eq('opportunity_id', opportunityId).order('status').order('due_at').limit(25).then(must),
  ])
  const model = await routingModel(ctx, 'opportunity_summary_model')
  const content = await chatCompletion(ctx, 'opportunity chat', 'POP CRM Opportunity Chat', model, {
    messages: [
      { role: 'system', content: `Answer as a CRM assistant using only the provided CRM context. If the context is insufficient, say what is missing. Keep the answer concise and action-oriented. ${QUOTED_EMAIL_RULE}` },
      { role: 'user', content: JSON.stringify({ question, opportunity: context, quotedEmails: emails, notes, tasks }) },
    ],
    temperature: 0.2,
  })
  return String(content || '').trim()
}
