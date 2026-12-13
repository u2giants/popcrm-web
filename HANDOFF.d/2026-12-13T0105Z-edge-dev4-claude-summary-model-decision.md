# Handoff — POP CRM AI routing done; summary model decision waits on data

Issue: https://github.com/u2giants/popcrm-web/issues/88 (decision) · done work: https://github.com/u2giants/popcrm-web/issues/83

## 0. BUSINESS DECISIONS ONLY THE OWNER CAN MAKE
Which model writes opportunity summaries: Claude Haiku (`claude-haiku-5-5`) or GPT-6 Luna (`gpt-6-luna`). Albert (2026-12-12): "until we have opportunities i can't make that decision" — decide after a bake-off on real opportunities. Alternative he may pick: raise the CRM OpenAI spending limit and keep Luna.

## 1. What this application is
POP CRM (`u2giants/popcrm-web`). Host workers in https://github.com/u2giants/popcrm-web/blob/main/workers/crm-worker-supabase.mjs run on hetz from the checkout `/worksp/popcrm-web` (systemd timers + Docker container `popcrm-fireflies`), env in hetz `/home/ai/.crm-worker.env` (see https://github.com/u2giants/popcrm-web/blob/main/docs/deployment.md).

## 2. What we set out to do, and why
Owner ruling 2026-12-11: OpenAI/Claude calls go direct first (free allotment), Straitly only when credit runs out, set in Central Admin. Then (2026-12-12) move opportunity summaries to batch (about half price).

## 3. Current state — what is true right now
- Live calls follow `core.get_ai_model_routes('popcrm')`: direct first, Straitly on credit/quota/billing-limit errors (PRs #84, #85, #87). Routes today: `gpt-6-luna` and `claude-haiku-5-5` → direct, fallback `straitly-direct`.
- Summaries run in batch mode from the 6-hourly `summarize` timer via the direct provider batch API, never Straitly (PR #86, https://github.com/u2giants/popcrm-web/blob/main/workers/lib/summary-batch.mjs). Per-email summary refresh is off in batch mode; `SUMMARY_MODE=live` restores the old path.
- Keys installed in hetz env: `STRAITLY_API_KEY` (1Password `straitly ai api endpoint API keys`, field `api key for CRM`), `ANTHROPIC_API_KEY` (item `ai provider api keys openai deepseek claude`, field `claude anthropic CRM API Key haiku-only`). Both returned HTTP 200 on 2026-12-12.
- Summary model is the default `GPT_6_LUNA` (no Central Admin assignment). The CRM OpenAI account returns `billing_hard_limit_reached`, so OpenAI batches fail; live OpenAI calls fall back to Straitly (proven 6:56 PM EST 2026-12-12).
- No `crm.email_message` row has `opportunity_id`, so nothing is due; the summarize run logged `due:0`.

## 4. Everything we tried that did NOT work
- OpenAI batch test → HTTP 400 `billing_hard_limit_reached`.
- Straitly field `general/test api key` → HTTP 401 (dead).

## 5. Root causes and key findings
- OpenAI's out-of-budget error was not in the fallback list; fixed in #87 and reported to the coordinator session for Oracle/PopDAM/DesignFlow.
- Anthropic batch proven: `msgbatch_014NxiNAGeBvdnW7jK1V7XC9` succeeded with the CRM key.
- No earlier Haiku vs Luna bake-off exists for this function.

## 6. Exact next steps
1. Check whether opportunities have emails: count `crm.email_message` rows with non-null `opportunity_id`. If zero, stop; nothing to do.
2. When there are ~20+: run a bake-off of `claude-haiku-5-5` vs `gpt-6-luna` on the summary prompt (`SUMMARY_SYSTEM_PROMPT` in the worker), record it with the `bake-off-log` skill under `evals/bakeoffs/`, show Albert.
3. Albert picks; set `opportunity_summary_model` in Central Admin (or raise the OpenAI limit). If Haiku, batches go to Anthropic automatically.
4. Verify: next `summarize` run logs `summarize-batch` with `submitted>0`, the following run `applied>0`, and the opportunity shows a fresh summary. Close #88.

## 7. Constraints and gotchas in force
- Batches never go to Straitly (owner rule 2026-12-11).
- The `popcrm-fireflies` container keeps its env from creation; after env changes recreate it (preserving labels/network/mount), don't just restart.
- A running batch blocks new submissions until it ends (by design; no local state).

## 8. Access and environment
SSH `ai@hetz`; `sudo -n systemctl start popcrm-summarize.service`; logs via `journalctl -u popcrm-summarize.service`. Secrets only through 1Password `vibe_coding` with op:// references.

## 9. Open questions and risks
- Whether Albert raises the OpenAI spending limit; until then any OpenAI batch fails loudly in the summarize log.
