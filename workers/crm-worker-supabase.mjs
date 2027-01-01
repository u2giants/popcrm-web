import { pathToFileURL } from 'node:url'
import { drainFirefliesRetries, findMissingMeetings, firefliesImport } from './fireflies.mjs'
import { contactSync } from './jobs/contact-sync.mjs'
import { applyIgnoreRules } from './jobs/ignore-rules.mjs'
import { outlookIngest } from './jobs/outlook.mjs'
import { reroute } from './jobs/reroute.mjs'
import { summarize } from './jobs/summarize.mjs'
import { errorFields, log, logCrash, setLogJob } from './lib/log.mjs'
import { validateCommandEnvironment } from './lib/worker-foundation.mjs'
import { createRuntime, loadEnvironmentFile, workerCommit } from './runtime.mjs'
import { firefliesServer } from './server.mjs'

// Timer-run commands (systemd popcrm-*.timer units). Saved Fireflies
// deliveries (#68, #129) drain at the start of each of these, whichever fires first.
const TIMER_COMMANDS = new Set(['outlook-ingest', 'reroute', 'contact-sync', 'summarize', 'apply-ignore-rules'])

export async function main(argv = process.argv, env = process.env, overrides = {}) {
  const command = argv[2] || 'help'
  setLogJob(command)
  loadEnvironmentFile(env)
  log('info', 'job_started', { commit: workerCommit(env), message: `crm-worker ${command}: commit ${workerCommit(env)}` })
  validateCommandEnvironment(command, env)
  const ctx = createRuntime(env, overrides)
  if (TIMER_COMMANDS.has(command)) {
    try {
      await drainFirefliesRetries(ctx)
    } catch (error) {
      // A stuck retry queue must not take the timer command down with it.
      log('warn', 'fireflies_retry_drain_failed', errorFields(error))
    }
  }
  if (command === 'reroute' && ctx.env.FIREFLIES_API_KEY?.trim()) {
    try {
      await findMissingMeetings(ctx)
    } catch (error) {
      log('error', 'fireflies_meeting_search_failed', errorFields(error))
    }
  }
  if (command === 'outlook-ingest') await outlookIngest(ctx)
  else if (command === 'reroute') await reroute(ctx)
  else if (command === 'fireflies-server') await firefliesServer(ctx)
  else if (command === 'fireflies-import') await firefliesImport(ctx, argv[3])
  else if (command === 'contact-sync') await contactSync(ctx)
  else if (command === 'summarize') await summarize(ctx)
  else if (command === 'apply-ignore-rules') await applyIgnoreRules(ctx)
  else log('info', 'usage', { message: 'Usage: node workers/crm-worker-supabase.mjs <outlook-ingest|reroute|fireflies-server|fireflies-import <meeting id>|contact-sync|summarize|apply-ignore-rules>' })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // Node would print the raw error, which can hold an address or a name.
  const crash = (error) => { logCrash(error); process.exit(1) }
  process.on('uncaughtException', crash)
  await main().catch(crash)
}
