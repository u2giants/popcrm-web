---
issue: 43 # u2giants/central_admin, not this repository
status: OPEN
owner: unassigned (written by the CRM 78 chat, 89961f90)
summary: The Admin Portal's hourly OpenRouter price check stopped recording prices on December 24; likely cause and repair steps.
kind: handoff
read-when: Working on central_admin issue 43, or CRM ignores the validated OpenRouter provider order
---
# OpenRouter price check has stopped (central_admin issue 43)

The work is in [u2giants/central_admin](https://github.com/u2giants/central_admin), tracked by [issue 43](https://github.com/u2giants/central_admin/issues/43). This file is here because a merge to that repository redeploys its development site.

## 0. Business decisions only the owner can make
None. Nothing in this workstream needs the owner.

## 1. What this application is
The POP Admin Portal (https://admin.designflow.app; Express and React, run by Coolify) is where POP chooses the AI models its apps use. Its server also runs the "prober": an hourly job that checks OpenRouter prices for every app. OpenRouter is a reseller that offers one AI model through many hosting companies ("providers"). PopCRM (https://crm.designflow.app), DesignFlow, Oracle and PopDAM read the results from the shared Supabase database, table `core.ai_provider_registry`.

## 2. What we set out to do, and why
The chat's own job was [CRM issue 78](https://github.com/u2giants/popcrm-web/issues/78): make PopCRM follow the [company-wide provider rules](https://github.com/popcre/shared-db/blob/main/docs/ai-provider-registry.md). While proving it, we saw that the stored prices were old. That is a separate fault and was not worked on. A proposal card for it was shown on December 25 and never started.

## 3. Current state
- **Issue 78 is finished.** [Pull request 200](https://github.com/u2giants/popcrm-web/pull/200) is merged ([acdbff80](https://github.com/u2giants/popcrm-web/commit/acdbff80530adc7e62cdc3962b1e19e1039dd71b)), its [release](https://github.com/u2giants/popcrm-web/actions/runs/51985443602) passed, and the meetings service ran that commit on December 26. Nothing is left there.
- **Price check: not started.** No code, branch or pull request exists. On December 31, 10:41 AM EST the newest price check of any model was December 24, 6:41 PM EST; the rest were from December 23. The figures are in issue 43.
- **Effect:** when a model's prices are over 8 hours old, apps ignore the validated provider order and let OpenRouter sort by price. Blocks still apply.

## 4. What did not work
No repair was tried. Two readings are ruled out:
- "Those models are no longer in use": most are assigned to live features, and the prober also considers every model that has a registry row.
- "CRM is reading it wrong": the dates were read directly from the table.

## 5. Root causes and key findings
**Likely cause, from the code at [eaba165e](https://github.com/u2giants/central_admin/commit/eaba165e6f471902cec7b36cd49db0ab8860ec5a); no run log has been read.** The queue is starved:
- Each run handles [3 models](https://github.com/u2giants/central_admin/blob/eaba165e6f471902cec7b36cd49db0ab8860ec5a/server/src/prober/providerProber.ts#L24). [Never-checked models go first, then by name](https://github.com/u2giants/central_admin/blob/eaba165e6f471902cec7b36cd49db0ab8860ec5a/server/src/prober/providerProber.ts#L319).
- `core.record_ai_provider_prices` only updates existing rows ([migration](https://github.com/popcre/shared-db/blob/main/supabase/migrations/20261225163002_ai_provider_registry_validated_prices.sql)). A model with no row never gets a check time, so it stays first unless the run creates a row for it.
- Six assigned names have no row; three alone fill every run: `google/gemini-decision-2`, `mongodb/rerank-3`, `mongodb/rerank-3-lite`. The other three are Oracle's names with an `openrouter/` prefix, which [isOpenRouterModelId](https://github.com/u2giants/central_admin/blob/eaba165e6f471902cec7b36cd49db0ab8860ec5a/server/src/prober/providerProber.ts#L190) does not remove.

**Other possible causes:** the schedule is off (it needs `PROVIDER_PROBER_SCHEDULE=hourly`), a run is stuck (a new run is refused while one is marked running), or runs fail. See [proberService.ts](https://github.com/u2giants/central_admin/blob/eaba165e6f471902cec7b36cd49db0ab8860ec5a/server/src/prober/proberService.ts). Run history is kept in memory, 24 runs at most, and is lost at a restart.

## 6. Exact next steps
1. Read the prober's status and latest run log with [provider-prober.sh](https://github.com/u2giants/central_admin/blob/main/scripts/provider-prober.sh) (`status`, then `run-log <id>`). Its header shows how to supply the token. You'll know it worked when a log names the models that run chose.
2. Compare with section 5. If the logs show a "cap:" line and the same three models every hour, the cause is proven. If not, follow what the status shows (schedule off, stuck, or failed). You'll know it worked when issue 43 records the proven cause.
3. If starvation is proven, make the smallest fix in [providerProber.ts](https://github.com/u2giants/central_admin/blob/main/server/src/prober/providerProber.ts): a model whose prices cannot be recorded must not hold a place in every run, and an `openrouter/` prefix must be removed before the model is looked up. Add tests for both to [provider-prober.test.ts](https://github.com/u2giants/central_admin/blob/main/server/__tests__/provider-prober.test.ts). You'll know it worked when the tests fail on the old code and pass on the new.
4. Merge, release to development, then production, by that repository's [AGENTS.md](https://github.com/u2giants/central_admin/blob/main/AGENTS.md). You'll know it worked when the live portal shows the new commit.
5. Run the prober once by hand, then let one hourly run pass. You'll know it worked when every in-use OpenRouter model that has a registry row has a `price_checked_at` under 8 hours old, including one written by a scheduled run.
6. Record the proof on issue 43, close it, and delete this file. You'll know it worked when the issue is closed and the file is gone from `main`.

## 7. Constraints and gotchas
- No database structure changes in central_admin or here; those start in [popcre/shared-db](https://github.com/popcre/shared-db).
- The prober must not send chat requests to embedding, decision or reranking models, and must never block a model's only provider. This broke Oracle on December 12: [issue 25](https://github.com/u2giants/central_admin/issues/25).
- Probes cost money. Keep the per-run limits; do not simply raise the limit of 3 to hide the starvation.

## 8. Access and environment
- Shared database: Supabase project `qsllyeztdwjgirsysgai`; read-only access was enough for all figures here.
- Prober token: 1Password vault `vibe_coding`, item "Provider prober trigger token - central_admin POP Admin (production)". It was not used in this chat.
- GitHub login `u2giants`.

## 9. Open questions and risks
- The cause is not proven until step 2.
- Decision, December 31, 2026: record the fault, do not repair it. This chat was told to wrap up and start nothing new.
- Minor and harmless: [Dockerfile.worker.dockerignore](https://github.com/u2giants/popcrm-web/blob/main/Dockerfile.worker.dockerignore) still lists `workers/provider-registry-test-vectors.json`, which pull request 200 deleted. Remove the line in the next change to that file; it needs no release of its own.
