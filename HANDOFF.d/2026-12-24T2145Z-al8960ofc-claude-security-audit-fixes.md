---
issue: 147                            # tracking card; done when all ten security plans have live proof
status: OPEN
owner: next coordinator session (written by claude/ecstatic-jepsen-5116cd)
---

# Security audit of POP CRM: ten planned fixes, none started

**This repository is public.** Seven of the ten plans are private drafts. This file names them by number only. Do not describe them here, or in any issue, commit, branch name or pull request, until each fix is live.

## 0. Business decisions only the owner can make

One, and only after a session has prepared it:
- **Who is in sales, and who is a sales assistant?** Plan GHSA-74p3-5334-wprw step 2 works this out from company records, then gives Albert one short list of names to confirm. Recommendation: confirm the list as prepared. It blocks step 5 of that plan (release), not steps 3 and 4. Put it on the private page "Questions for Albert", never in this repository.

Already settled, do not re-ask:
- 2026-12-24, Albert, Q69: he chose "A". Only popcre.com addresses get CRM automatically ([rule](https://github.com/popcre/shared-db/blob/main/docs/business-rules/customers-contacts-and-organizations.md#who-gets-crm-access-automatically)).
- 2026-12-24, Albert, Q70: "Admins, sales, and sales assistants" may add and change customers and contacts. Licensing may not ([rule](https://github.com/popcre/shared-db/blob/main/docs/business-rules/customers-contacts-and-organizations.md#who-may-add-and-change-customers-and-contacts-in-crm)).
- 2026-12-24, Albert: use a coordinator "and have individual nested opus 5.6 low subsessions fix each".

Both rules arrive with https://github.com/popcre/shared-db/pull/8237. If the links do not open at the right heading, that pull request has not merged yet: check it first.

## 1. What this application is

POP CRM is the internal customer-relationship app of POP Creations, a licensed consumer-products company. Staff use it for customers, contacts, programs, incoming email and meeting notes.
- Website: https://github.com/u2giants/popcrm-web, React and TypeScript, at https://crm.designflow.app (preview https://crm-dev.designflow.app). A code push to `main` releases it.
- Background jobs: the `workers/` folder of the same repository, run on the server `hetz` (see [deployment](https://github.com/u2giants/popcrm-web/blob/main/docs/deployment.md)).
- Data: one Supabase database shared with sibling apps. The browser talks to it directly, so the database's own rules are the real protection. Its structure is owned by https://github.com/popcre/shared-db.

## 2. What we set out to do, and why

Albert asked for a security audit of the whole codebase and a full fix plan on GitHub for every issue found. At wrap-up he answered the two business questions and asked for a coordinator to carry out the fixes.

## 3. Current state

- Audit: complete, against commit [`b5db990d`](https://github.com/u2giants/popcrm-web/commit/b5db990dc8d9856304f9b34ecff7d98dd024cd7e). Seven new findings, and three from November that are still unfixed.
- Plans: ten filed. The seven new ones were read back from GitHub and match what was written.
- Fixes: **none started.** No code, data, setting or database object was changed. Database access was read-only.
- Lint, tests and build were not run, because no code changed.
- Tracking card: https://github.com/u2giants/popcrm-web/issues/147.

| Plan | Priority | Touches | Must follow |
|---|---|---|---|
| GHSA-r5wr-ff8h-ww7p | P1 | shared-db | none |
| https://github.com/u2giants/popcrm-web/issues/98 | P2 | GitHub settings, one document | none |
| GHSA-45hf-q435-xw66 | P2 | `workers/` | none |
| GHSA-6ph3-j92f-p26f | P2 | shared-db | none |
| GHSA-g8cx-p8pj-jhw4 | medium | shared-db, website | GHSA-6ph3-j92f-p26f (same database objects) |
| GHSA-74p3-5334-wprw | P2 | shared-db, website | GHSA-r5wr-ff8h-ww7p; section 0 before release |
| GHSA-65cw-3mhm-hmjf | low | website | GHSA-74p3-5334-wprw (same files) |
| GHSA-xqg7-v5v9-f4xv | medium | `workers/`, website | GHSA-45hf-q435-xw66 (same worker file) |
| https://github.com/u2giants/popcrm-web/issues/97 | P3 | packages | none, but not beside another package change |
| https://github.com/u2giants/popcrm-web/issues/96 | P2 | web server headers | last, so every screen is checked in its final form |

Read a private plan, signed in as `u2giants`: `gh api repos/u2giants/popcrm-web/security-advisories/<GHSA id> --jq .description`.

## 4. What did not work, or was ruled out

- `npm audit fix --force` would downgrade the Excel package and break it. Use the route in issue 97.
- Dropped as findings after checking: open public sign-up (already blocked), the self-hosted build machine (outside pull requests do not reach it), and no rate limit on the assistant (staff only).
- `ai-kb record` marked the owner's chat rulings as only "proposed", because it accepts nothing but a file as proof. They were written into the guide as dated sections instead.
- No fix was attempted, so there are no failed fixes. Section 7 of each new plan lists the approaches rejected and why.

## 5. Root causes and key findings

- Hiding a screen protects nothing here. A permission fix must be made in the database, with the screen only mirroring it.
- No leaked password or key was found in the current files or in the history outside `shared-db/`. Only common formats were checked.
- One [shared-db change](https://github.com/popcre/shared-db/blob/main/supabase/migrations/20261226164508_handle_new_user_accepts_sso_invitation.sql) landed after the audit in an area it covered. It was read, and no plan needs to change for it.
- Roles and access are owned by DesignFlow user administration ([ruling 6.33](https://github.com/popcre/shared-db/blob/main/docs/owner-rulings-part-4.md)).

**Other reviews filed issues 99 to 146 the same day, and [another coordinator](https://github.com/u2giants/popcrm-web/blob/main/HANDOFF.d/2026-12-24T2137Z-al8960ofc-claude-architecture-review-fixes.md) is planned for 99 to 110.** Work that may collide, judged from their titles and that handoff:

| Ours | Theirs | What to do |
|---|---|---|
| GHSA-45hf-q435-xw66, GHSA-xqg7-v5v9-f4xv | 99, 102, 106, 112, 118, 125 (background jobs) | One session at a time on the worker file. Ours before 106. |
| GHSA-xqg7-v5v9-f4xv | 99, 125 (how email is filed) | Read all three plans first and agree one design. |
| GHSA-74p3-5334-wprw, GHSA-65cw-3mhm-hmjf | 100, 103, 107, 108, 116 (drawers, dialogs, data access) | Take turns. Ours before 107 and 108. |
| GHSA-g8cx-p8pj-jhw4 | 109 (Data Admin) | Ours before 109. |
| 97 | 140, 146 (tools and packages) | One at a time. |
| 98 | 137 (checks before release) | 98 does **not** make pull requests mandatory. It only stops `main` being rewritten or deleted. |

## 6. Exact next steps

1. Start the coordinator with the prompt at the end of this file. *Worked when* it has listed every session, branch and pull request already open on this repository, and agreed file order with the other coordinator if that one is running.
2. Wave 1, together: GHSA-r5wr-ff8h-ww7p, issue 98, GHSA-45hf-q435-xw66. *Worked when* each has live proof on its card.
3. Wave 2: GHSA-6ph3-j92f-p26f, issue 97, and GHSA-74p3-5334-wprw once GHSA-r5wr-ff8h-ww7p is live. *Worked when* as above, with the names in section 0 confirmed before GHSA-74p3-5334-wprw is released.
4. Wave 3: GHSA-g8cx-p8pj-jhw4, GHSA-65cw-3mhm-hmjf, GHSA-xqg7-v5v9-f4xv, each after the plan it follows. *Worked when* as above.
5. Wave 4: issue 96. *Worked when* every screen works and the live site sends the enforcing header.
6. Close issue 147 and delete this file. *Worked when* all ten boxes on issue 147 are ticked.

## 7. Constraints and gotchas

- Keep private plans private, as stated at the top. `popcre/shared-db` is public too.
- Never publish a draft advisory. When its fix is proven live, set it to closed.
- Database structure changes only through `popcre/shared-db` with its `shared-db-change` procedure. The `shared-db/` folder here is an automatic copy; never edit it.
- [AGENTS.md](https://github.com/u2giants/popcrm-web/blob/main/AGENTS.md) allows direct commits to `main`. With this many sessions active, use one branch and one pull request per plan.
- Worker changes are not live until the server folder is updated and the service restarted.
- For GHSA-74p3-5334-wprw, grant roles before release. The plan says why.
- Line numbers in the seven new plans are from `b5db990d`; the November plans are older. Find code by name.

## 8. Access and environment

- `gh` is signed in as `u2giants`, administrator of both repositories. The Supabase connector gives read access.
- Credentials are in 1Password vault `vibe_coding` ([list](https://github.com/u2giants/popcrm-web/blob/main/docs/1password.md)). Never print values.
- Checks: `npm ci`, then `npm run lint`, `npm test`, `npm run build`.
- Commit as `Albert Hazan <u2giants@users.noreply.github.com>`. Sign GitHub posts with `$AI_GH_SIGNATURE`.

## 9. Open questions and risks

- The three November plans were not re-audited line by line. Each session must first confirm its finding still exists.
- Whether anyone ever misused a finding was not investigated.
- Main risk: two sessions editing the same file, because several reviews are being carried out at once.
- 2026-12-24 decision: the cards on GitHub are the plans' only home; there are no separate plan files.

## Coordinator prompt

```text
You are the coordinator for ten planned security fixes to POP CRM (repository https://github.com/u2giants/popcrm-web, branch main). Goal: finish and prove live every fix from the 2026-12-24 security audit. The audit and all ten plans are done. No fix has been started.

Albert asked for this setup in his words: "act as coordinator and have individual nested opus 5.6 low subsessions fix each". Start the sessions below without asking again.

READ FIRST
1. https://github.com/u2giants/popcrm-web/blob/main/AGENTS.md
2. https://github.com/u2giants/popcrm-web/blob/main/HANDOFF.d/2026-12-24T2145Z-al8960ofc-claude-security-audit-fixes.md (order, overlaps, traps)
3. https://github.com/u2giants/popcrm-web/issues/147 (tracking card)
Do not re-plan. Each plan is its own card. Read a private one with:
gh api repos/u2giants/popcrm-web/security-advisories/<GHSA id> --jq .description

SECRECY
This repository and popcre/shared-db are public. The seven GHSA plans are private. Never describe those weaknesses in an issue, commit, branch name or pull request until the fix is live; name only the object being changed. Never publish an advisory. When its fix is proven live, set it to closed.

BEFORE STARTING ANYTHING
Other reviews filed issues 99 to 146 the same day, and another coordinator is planned for 99 to 110. List open sessions, branches and pull requests on this repository. If that coordinator is running, agree with it who edits which file first. Never run two sessions on the same files.

HOW TO RUN EACH FIX
- One nested session per plan: model claude-opus-5-6, effort low, fresh context, its own worktree.
- Its brief: the plan's card, the handoff link, the secrecy rule, the overlaps that apply, what must already have landed, and: "Confirm the finding still exists, then follow the plan and its launch prompt. One branch and one pull request. Update the card's STATUS table with evidence. Report only when finished, blocked, or needing a decision."
- The session does its plan's lead-only steps and may give helper-ok steps to Haiku at high effort.
- You do not write fixes. You start sessions, answer questions, check results and keep the order.

ORDER (start a fix only when what it follows is live)
- Wave 1, together: GHSA-r5wr-ff8h-ww7p (most serious), issue 98, GHSA-45hf-q435-xw66.
- Wave 2: GHSA-6ph3-j92f-p26f; GHSA-74p3-5334-wprw after r5wr; issue 97.
- Wave 3: GHSA-g8cx-p8pj-jhw4 after 6ph3; GHSA-65cw-3mhm-hmjf after 74p3; GHSA-xqg7-v5v9-f4xv after 45hf.
- Wave 4: issue 96, last.

ALREADY DECIDED BY ALBERT, 2026-12-24. DO NOT ASK AGAIN
- Only popcre.com addresses get CRM access automatically.
- "Admins, sales, and sales assistants" may add and change customers and contacts. Licensing may not.

ONE THING STILL NEEDS ALBERT
Before 74p3 is released, work out from company records who is in sales and who is a sales assistant. Ask Albert to confirm that one list of names on the private "Questions for Albert" page. Grant the roles through DesignFlow user administration first, and only then release.

LANDING
- Merge a pull request only after you have read its diff and lint, tests and build pass. Merge one at a time; the next session updates from main first.
- Database structure changes go through popcre/shared-db with the shared-db-change procedure, never here.
- Worker changes are live only after the server is updated and one run is watched.

A FIX IS DONE WHEN
Every box in section 13 of its plan is checked (the November plans may number this differently: use their definition of done), live proof is on its card, and you have verified it yourself. A session saying so is not proof. Then tick its box on issue 147 and start what follows it.

FINISH
When all ten are ticked, close issue 147 and delete the handoff file. If you must stop early, write a new handoff saying which plans are done, in progress and not started.

Start now with wave 1.
```
