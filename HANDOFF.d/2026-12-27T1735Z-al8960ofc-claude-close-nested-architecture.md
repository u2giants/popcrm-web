---
issue: 111                            # done when #99 to #110 are all closed with live proof (#188 is carried here too)
status: OPEN
owner: next coordinator session (written by claude/close-nested-architecture)
---

# Handoff: POP CRM architecture fixes, 5 of 12 finished, session tree closed December 27, 2026

Continues [the plan handoff of December 24](https://github.com/u2giants/popcrm-web/blob/main/HANDOFF.d/2026-12-24T2137Z-al8960ofc-claude-architecture-review-fixes.md). Where the two differ, this file is newer. Times for people are New York time (EST).

## 0. BUSINESS DECISIONS ONLY THE OWNER CAN MAKE

Questions live on the private page [Questions for Albert](https://claude.ai/artifact/HPPhzjVmFJRi5qUxeakGkW), where each has its background, choices and what happens if he waits. In chat give only the number, short title and link; never explain them again. Read the page before starting: Albert may have answered since. When he answers, act on it, record it on the issue and mark the question answered. All were open on December 27, 2026, 12:31 PM EST.

**This work's own question**

| Question | Blocks | Recommendation |
|---|---|---|
| **Q185: May the AI change the phone number of one test contact in POP CRM and put it back, with your sign-in?** A: yes. B: no, close fix 105 with the automatic tests only. | Task 2 (issue 105) | A |

**Other chats' open CRM questions that affect this work.** The chat named owns the question and acts on the answer; pass an answer on if Albert gives it here.

| Question | Owner | What it affects here | Recommendation |
|---|---|---|---|
| **Q171: May the AI save one new setting in the live CRM database: the list of the five people whose Fireflies meetings go into the CRM?** | "Open GitHub issues triage (PopCRM)", issue [178](https://github.com/u2giants/popcrm-web/issues/178) | [Pull request 211](https://github.com/u2giants/popcrm-web/pull/211) must not go live without it: no meetings would come in at all. 211 must land before task 4 | A: yes |
| **Q162: Should a meeting go into the CRM when one of the five was only invited, and a different colleague recorded it?** | same | not blocking; B is used until answered | A: yes |
| **Q163: Should the CRM also bring in the older meetings of the five that it missed since April 2026?** | same | not blocking | B: only those with someone from outside POP |
| **Q183: May the AI now install the POP CRM failure alerts on the server and send the three TEST emails?** | the best-practices tree, issue [138](https://github.com/u2giants/popcrm-web/issues/138) | until then nobody is emailed when a job fails, so task 1 must read the job logs itself | A: yes |
| **Q184: May the AI delete POP CRM's old database key from its server settings, now that the key is switched off?** | same, issue [127](https://github.com/u2giants/popcrm-web/issues/127) | edits the settings file that task 1's jobs read; agree a moment with task 1 | A: yes |
| **Q167: May a sales assistant also create departments, mark a contact as gone, and remove or merge contacts?** | "1. High-level Security & Vulnerability FIX CRM", issue [147](https://github.com/u2giants/popcrm-web/issues/147) | nothing here is blocked; an answer changes screens that tasks 5 to 8 move | A: departments and contacts only |

**Will need a yes later, not asked yet**
- **The old meetings containers** (task 1, last part): three stopped containers are deleted for good, and the way back to the old setup ends. Ask only when every timer job has had one clean day. Recommendation: yes.
- **Email of a parent company and its banner** (task 3): ask only if the company business rules do not say who gets it. Recommendation: the parent, as the CRM's own guide says.

**Already settled, do not re-ask**
- 2026-12-24, Albert: "act as coordinator and have individual nested opus 5.6 low subsessions fix each".
- 2026-12-24, **Q107: A**. The three live steps of issue 102 are allowed, with safeguards. The timer jobs are its third step. Its condition: "the new meetings service has run cleanly for one full day, going back to the old setup has been tested on one job, and the change to the server's safety rules is written down and removed afterwards". The coordinator checks each safeguard; if one fails, the work stops and Albert is asked. [Record](https://github.com/u2giants/popcrm-web/issues/102#issuecomment-8053606918).
- 2026-12-27, **Q172: A**. Used up: the live test of issue 104 ran, its eight test records and the test meeting are gone. It does not allow any further use of Albert's sign-in.
- **Q104: A** (one restart permission) has ended. It allows nothing now.
- 2026-10-27, Albert: a sender's web domain belongs to a Customer only when it equals that Customer's domain or is a subdomain of it, and exactly one Customer matches ([rule](https://github.com/popcre/shared-db/blob/main/docs/business-rules/customers-contacts-and-organizations.md#customer-lifecycle)).

## 1. What this application is

POP CRM is the internal customer-relationship app of POP Creations, a licensed consumer-products company. Staff use it for customers, contacts, departments, programs, incoming email, meeting notes and tasks.

- **Website:** https://github.com/u2giants/popcrm-web (public, branch `main`), React and TypeScript. Live at https://crm.designflow.app. A push of code to `main` releases it through GitHub Actions, GHCR and Coolify. https://crm.designflow.app/version.json shows the live commit. Pushes that change only `shared-db/` or Markdown start no release.
- **Meetings, Ask AI and error reports:** one always-on service, the Coolify app `popcrm-worker`, replaced by every release. https://crm-fireflies.designflow.app/health returns its commit as `git_sha`. Fireflies is the outside service that records meetings.
- **Five timer jobs** on the server `hetz`: `outlook-ingest` every 15 minutes; `reroute` 12:05 and 6:05, `apply-ignore-rules` 12:35 and 6:35, `summarize` 1:20 and 7:20, each morning and evening; `contact-sync` 2:10 AM. They still run from a server folder that follows `main` within ten minutes. Moving them to the tracked release is task 1.
- **Data:** one Supabase database shared with sibling apps. Its structure belongs to https://github.com/popcre/shared-db.
- **Server settings:** https://github.com/u2giants/ansible.

## 2. What we set out to do, and why

An architecture review on December 24 ([issue 111](https://github.com/u2giants/popcrm-web/issues/111)) found 12 faults and wrote one complete plan per fault, issues 99 to 110. This session was the coordinator: one nested chat per issue, every change read and merged by the coordinator, proven live, then closed. Goal: all 12 closed with live proof. Albert closed the tree on December 27 with `close-nested` and asked that every question and open task be in this file.

## 3. Current state

**Checked December 27, 2026, 12:20 to 12:31 PM EST:** website and `popcrm-worker` both run [37f6b982](https://github.com/u2giants/popcrm-web/commit/37f6b98298ca6598d6ca0e66e2b709b8bc7d2f52) and answer.

### Landed

| Issue | Result | Pull requests |
|---|---|---|
| [99](https://github.com/u2giants/popcrm-web/issues/99) email under the right customer | closed, proven | [157](https://github.com/u2giants/popcrm-web/pull/157) |
| [100](https://github.com/u2giants/popcrm-web/issues/100) side-panel choice is kept | closed, proven | [163](https://github.com/u2giants/popcrm-web/pull/163) |
| [101](https://github.com/u2giants/popcrm-web/issues/101) database copies start no release | closed, proven | [155](https://github.com/u2giants/popcrm-web/pull/155) |
| [103](https://github.com/u2giants/popcrm-web/issues/103) one refresh map | closed, proven | [171](https://github.com/u2giants/popcrm-web/pull/171) |
| [104](https://github.com/u2giants/popcrm-web/issues/104) all-or-nothing changes | closed, proven December 27 | [206](https://github.com/u2giants/popcrm-web/pull/206), [popcre/shared-db 8448](https://github.com/popcre/shared-db/pull/8448) |
| [102](https://github.com/u2giants/popcrm-web/issues/102) steps 1 to 5 | live; issue open | [182](https://github.com/u2giants/popcrm-web/pull/182), others on the issue |
| [105](https://github.com/u2giants/popcrm-web/issues/105) | live as 37f6b982; live effect not measured; issue open | [218](https://github.com/u2giants/popcrm-web/pull/218), others on the issue |

- **Ready, not merged on purpose:** [u2giants/ansible 50](https://github.com/u2giants/ansible/pull/50) (task 1) and [208](https://github.com/u2giants/popcrm-web/pull/208) (issue 140, step 3).
- **Not started:** 106, 107, 108, 109, 110, 188.
- **Not proven live for 104:** mail of the same sender under another customer, renaming an archived program, two people at once. Database tests cover all three.

### Tree closed

| Session | Final state | Branches |
|---|---|---|
| Coordinator, "3. Architecture & Design Review FIX CRM" (`local_3681c842-8df5-4ab2-b40e-9f5b462b364e`) | wrapped up | only this handoff's |
| CRM 102 (`local_64842eb0-7f3e-49e4-af63-847c2c426036`) | wrapped up, idle | landed, except `claude/popcrm-worker-jobs` in u2giants/ansible, kept for pull request 50 |
| CRM 104 (`local_7d6d007c-049f-4b14-81dc-9d725820581c`) | wrapped up, idle | landed |
| CRM 105 (`local_36747042-8d93-44ff-a0c9-a401aba409ad`) | wrapped up, idle | landed |
| CRM 99 (`local_0f1b9c69-501c-47fc-8229-8a67e1738a12`), 100 (`local_21f3c8ba-1829-4f00-8d35-4e396b1aa872`), 101 (`local_ecbe3d3b-ce81-4d76-94d0-0ba5db9638a8`), 103 (`local_54c7f6fe-cf18-4d27-9283-d2d0c30d6951`) | archived | landed |

**Child handoffs:** no files. CRM 102's handover is [a comment on issue 102](https://github.com/u2giants/popcrm-web/issues/102#issuecomment-8126191318), CRM 105's is [on issue 105](https://github.com/u2giants/popcrm-web/issues/105#issuecomment-8126144871). [Tidy ledger](https://github.com/u2giants/popcrm-web/issues/111#issuecomment-8071569669).

## Open tasks

Order: task 0 first. Task 3's lookup and count can start at once; task 1 after a clean task 0; task 2 when Q185 is answered. 4 after 1, 3 and the other worker changes. Then the browser tasks one at a time: 5 after 2, 6 after 5, 7 after 6, 8 after 7 and 4. Nothing was grouped: each has its own outcome.

### Task 0, for the coordinator itself: end the hold on worker changes

A hold is in force: nothing that touches `workers/`, `Dockerfile.worker` or `package-lock.json` may merge until the clean-day check is posted on issue 102. Several other chats wait for it. The clean day of `popcrm-worker` runs from **12:55 PM EST December 26 to 12:55 PM EST December 27, 2026**. It was not over when this file was written, so it is **not checked**.

1. Confirm that no commit after [acdbff80](https://github.com/u2giants/popcrm-web/commit/acdbff80) changed `workers/`, `Dockerfile.worker` or `package-lock.json` before the check. None had, at 12:34 PM EST.
2. `ssh ai@hetz`, read only: for each of the five jobs `journalctl -u popcrm-<job>.service --since "2026-12-26 17:55 UTC"`. Every run must have succeeded. Do not rely on failure emails. `outlook_cursor_no_progress` only means "no new mail".
3. `/health` answers 200, the `popcrm-worker` container has 0 restarts, `crm.fireflies_retry` is empty.
4. Look in the CRM's meeting rows for a real meeting that arrived since December 25. None had by December 26; without one, say that this path is still unproven.
5. "Going back": the old Supabase key was switched off company-wide on December 26, 10:31 PM EST. Check, setting names only, whether the stopped container `popcrm-fireflies` was made with the new key. If not, that way back is dead: say so on issue 102 and use "redeploy an earlier `sha-` image" instead. Never start it to find out.
6. Post the result on issue 102. *Clean:* start task 1 and lift the hold in the order below. *Not clean:* stop, and tell Albert, as Q107 requires.

**Merge order after the hold, one at a time, each live before the next:**
1. [208](https://github.com/u2giants/popcrm-web/pull/208), at a moment agreed with task 1's session. It only adds type comments to ten job files; the best-practices coordinator found the running code at head 7f0ca938 identical. Read it yourself, then merge.
2. The next plan of [issue 147](https://github.com/u2giants/popcrm-web/issues/147), then [211](https://github.com/u2giants/popcrm-web/pull/211) (after Q171), then [125](https://github.com/u2giants/popcrm-web/issues/125), as proposed on [issue 140](https://github.com/u2giants/popcrm-web/issues/140).
3. [214](https://github.com/u2giants/popcrm-web/pull/214) (issue 97, packages) and [213](https://github.com/u2giants/popcrm-web/pull/213) have no agreed place yet. Agree one with their owners.

These belong to other chats. Merge only 208 yourself; for the rest give the turn.

### Task 1. Issue 102: move the five timer jobs to the tracked release

- **Goal:** every background job runs from the same released image as the service, and going back works.
- **State:** the service has moved. The jobs' role is written in [ansible 50](https://github.com/u2giants/ansible/pull/50), head eb16053c, accepted by the coordinator at fa6c905e; its session reports that only `main` was merged in since. Its switch list is empty. **Its `lint` check is red**; the session reports the cause as galaxy.ansible.com answering 503. It must be green before the merge. Nothing has been applied to the server.
- **Starts only when** task 0 is posted as clean.
- **Next action:** follow [the handover](https://github.com/u2giants/popcrm-web/issues/102#issuecomment-8126191318) and [the step D plan](https://github.com/u2giants/popcrm-web/issues/102#issuecomment-8072724791): rerun the failed check, merge 50, then D1 (empty list), D2 (`apply-ignore-rules`), D3 (going back on purpose), D4 (forward again), D5 (the other four, one at a time, `contact-sync` last). No release may be in progress at a switch. The production check must run on Linux with Albert's exact words from Q107; if it refuses, stop and report its words.
- **Clean-up, after all five jobs had one clean day from the image:** the handover's list: old role files, `systemd/` copies, documents, the three stopped containers (Albert's yes first), the watcher's `popcrm-fireflies` line, the temporary address `crm-worker.designflow.app`, one title in the 1Password index.
- **Tell** the best-practices coordinator when the jobs have moved: its issues 127, 138 and 140 use the same server files.
- **Outdated in the handover:** it says the test meeting `bf74146e` still exists. It was deleted on December 27 under Q172.
- **Done when:** each job completed one run from the image with the released commit, going back was tested on one job, the documents are corrected, every box in section 13 is ticked, and https://github.com/u2giants/popcrm-web/issues/102 is closed.
- **Resume from:** `claude/popcrm-worker-jobs` in u2giants/ansible; fresh from `main` in popcrm-web.

### Task 2. Issue 105: prove live that one changed contact loads one contact

- **Depends on:** Albert's answer to **Q185**. Without a yes, use no sign-in and save nothing.
- **State:** live since December 27, 10:51 AM EST. One change caused 1 contact request instead of 10 in tests. Data Admin loading contacts only where needed is proven under task 5 and recorded on 105.
- **Next action on A:** record Albert's exact words on the issue, mark Q185 answered, run [the plan](https://github.com/u2giants/popcrm-web/issues/105#issuecomment-8124128171); [this comment](https://github.com/u2giants/popcrm-web/issues/105#issuecomment-8126144871) has the read-only query that finds the test contact. **On B:** record it and close with the automatic tests only.
- **Done when:** on A, the request counts match the plan's table in both windows, the phone number is back and the fingerprint matches (the coordinator checks this in the database itself); on B, the answer is recorded. Section 13 is ticked and https://github.com/u2giants/popcrm-web/issues/105 is closed.
- **Resume from:** fresh from `main`. No code change is expected.

### Task 3. Issue 188: who gets unbranded email on a domain shared by a parent and its banner

- **Goal:** guide, code and test agree on the owner of such email.
- **State:** not started, nothing counted. The guide says the parent; the code gives it to the banner. Contact sync already says the parent.
- **Next action:** load `pop-business-rules` and look for the rule. Only if it is silent, ask Albert one question on the page. Then count the affected emails, read only, names kept out of GitHub. If the parent is right, change the order **for shared domains only**: a plain swap would undo routing done by hand.
- **Depends on:** the lookup and count can start now. A code change touches `workers/crm-worker-supabase.mjs`, so it needs a turn after the hold, and must land before task 4.
- **Done when:** the four boxes in https://github.com/u2giants/popcrm-web/issues/188 are ticked, including a clean live `reroute` run, and it is closed. Never change rows marked `MANUAL`; export old values before correcting any stored row.
- **Resume from:** fresh from `main`.

### Task 4. Issue 106: split the background-job program (after: 1, 3)

- **Goal:** the one 1,957-line job file becomes one file per job, with no change in behavior.
- **State:** not started; plan complete.
- **Also after:** 208, 211, 213, 214, issue 125 and the worker plans of 147. Before starting, ask every coordinator of the CRM reviews whether a worker change is still open. Starting early means redoing the move.
- **Next action:** follow the plan in https://github.com/u2giants/popcrm-web/issues/106 and [the added points](https://github.com/u2giants/popcrm-web/issues/106#issuecomment-8046951544). In `routeEmail` the order of checks is behavior.
- **Done when:** section 13 is ticked, one good run of each job is shown from the released image, and 106 is closed.
- **Resume from:** fresh from `main`.

### Task 5. Issue 109: split Data Admin into its four tools (after: 2)

- **Goal:** each tool is its own page part and loads only its own data. Contacts load only on the tabs that use them; record that proof on 105 as well.
- **State:** not started; plan complete.
- **Next action:** the plan in https://github.com/u2giants/popcrm-web/issues/109. Other browser changes must not run beside it: ask the other coordinators first. If Q185 stays open for long, the coordinator may start this first, because 105 expects no more code changes.
- **Done when:** section 13 is ticked with live proof and 109 is closed. **Resume from:** fresh from `main`.

### Task 6. Issue 108: shared building blocks no longer depend on CRM screens (after: 5)

- **Goal:** the shared parts can change without touching a CRM screen. **State:** not started; plan complete.
- **Next action:** the plan in https://github.com/u2giants/popcrm-web/issues/108.
- **Done when:** section 13 is ticked with live proof and 108 is closed. **Resume from:** fresh from `main`.

### Task 7. Issue 107: split the CRM data-access file and switch type checking on (after: 6)

- **Goal:** the 1,694-line file is split by subject and type-checked throughout. **State:** not started; plan complete.
- **Next action:** tell the best-practices coordinator first, because step 5 of [issue 140](https://github.com/u2giants/popcrm-web/issues/140) waits for this. Then the plan in https://github.com/u2giants/popcrm-web/issues/107.
- **Done when:** section 13 is ticked with live proof, 107 is closed, and issue 140's owner knows. **Resume from:** fresh from `main`.

### Task 8. Issue 110: names in the code match POP's own terms (after: 7 and 4)

- **Goal:** "Buyer" no longer means every contact in the code. **State:** not started; plan complete.
- **Next action:** the plan in https://github.com/u2giants/popcrm-web/issues/110, checked against the [standard terms](https://github.com/popcre/shared-db/blob/main/docs/business-rules/standard-terms.md). A Buyer is a contact who qualifies through a company labeled Active Customer or Potential Customer.
- **Done when:** section 13 is ticked with live proof and 110 is closed. **Resume from:** fresh from `main`.

### Small leftovers, no session of their own

- [popcre/shared-db 8343](https://github.com/popcre/shared-db/issues/8343): a customer renamed by someone else sends no live update. First shared-db publishes `core.customer`, then `realtime.ts` subscribes. Not started; belongs to the shared-db queue.
- Not yet seen: a real meeting matched to a customer by the code of issue 99. Check together with task 0, step 4.
- The best-practices tasks (issues 127, 138, 140, 146, 207) are in [their own handoff](https://github.com/u2giants/popcrm-web/blob/main/HANDOFF.d/2026-12-27T1545Z-al8960ofc-claude-close-nested-best-practices.md) and need their own coordinator. Do not start them here.
- **Finish:** when 99 to 110 are closed, close 111, then delete this file and the December 24 one in the last pull request, once 188 is closed too.

## 4. What did not work, or was ruled out

- **Two clean days were lost.** Pull request 194 was merged by the coordinator during the first; 200 was merged by its owner about two hours before the second ended. Any worker merge restarts the count. That is why the hold is posted on issue 102.
- **Telling a chat it "could go next"** without reading the hold and its own text was the coordinator's mistake before 200. State the condition, not only the order.
- **Contact list search-as-you-type (105, steps 3 and 4)** was not built: the shared list from issue 120 already met the goal. Phase 2 of 105 is not needed: contacts show in under a second at about 9,000 rows.
- **Skipping the full reload when a merge deletes a contact link (105)** was rejected: the announcement names the kept contact, so another contact changed in the same step would be missed. A deleted link always reloads the list.
- **Lifting the server's safety rules for step D** is expected not to be needed; an existing narrow route covers it.
- **The production check on Windows** always refuses. Use Linux.
- **The CRM's test login** has no right to save, so live tests of saving need Albert's sign-in and his yes each time.
- Approaches rejected per issue are in section 7 of each plan.

## 5. Root causes and key findings

- Main cause across the review: business rules have no single home. Website, side panel and jobs each held a copy, and the copies disagreed.
- Every release replaces the `popcrm-worker` container, so its earlier log is gone. The timer jobs' logs stay on the server.
- A website-only release also redeploys the service with the same worker code. That does not restart the clean day.
- If only a worker part of a release fails, the website is live. Do not roll it back.
- A newer push replaces a waiting release. After a merge, confirm the live commit, not only the run's color; check it after the run has ended.
- `apply-ignore-rules` has no rules today and changes 0 emails, so it is a safe first job to move, but proves only that a job starts, reaches the database and stops.
- The change map for screens is [cacheMap.ts](https://github.com/u2giants/popcrm-web/blob/main/src/features/crm/cacheMap.ts); contact changes go through [contactLists.ts](https://github.com/u2giants/popcrm-web/blob/main/src/features/crm/contactLists.ts). Tasks 5 to 7 must keep both as the only place for refresh rules.

## 6. Exact next steps

1. Read the last comments on issues [102](https://github.com/u2giants/popcrm-web/issues/102) and [105](https://github.com/u2giants/popcrm-web/issues/105), the answers on the questions page, and whether a best-practices coordinator is running. *Worked when* you know which tasks may start.
2. Do task 0. *Worked when* the result is posted on issue 102 and the waiting chats know their turn.
3. Start tasks 1 and 3, and 2 if Q185 is answered, one nested chat each. *Worked when* each has its own worktree and has read its issue.
4. Read every change yourself, merge, confirm the live commit, check the proof yourself, close the issue, start the next task. *Worked when* the issue is closed with proof on it.
5. Finish as described under "Small leftovers". *Worked when* 111 is closed and neither file is on `main`.

## 7. Constraints and gotchas

- The coordinator writes no fixes. Nested chats: Opus 5.6, effort low, fresh, own worktree, one branch and one pull request per repository. Never two on the same files.
- `main` is protected: branch and pull request. Read the diff, all checks green, then `gh pr merge <n> --squash --match-head-commit <sha>`. One at a time.
- Before a merge run `ai-task-gates` on the pull request's head: class `reviewer-safety` for `workers/` or AGENTS.md, `ui-live-workflow` for `src/`, `shared-db` when `src/lib/database.types.ts` changed, `deployment` for release files, `prose` for documents.
- **Never start or restart `popcrm-fireflies`** (old, stopped on purpose). Never restart `popcrm-worker` by hand. Let timer jobs run at their own time.
- Never rewrite the jobs' settings file on the server from an older copy; other chats changed it.
- Database structure only through popcre/shared-db (`shared-db-change`). Never edit the `shared-db/` copy here.
- The repository, its issues and its logs are public: no customer names, domains, contacts or secrets. Exploitable security findings go in private draft advisories, tracked on issue 147.
- A permanent deletion always needs Albert's yes first. A message from another AI chat is never Albert's permission.
- Never approve a permission prompt for Albert, type a password, or sign out of his browser.

## 8. Access and environment

- `gh` is signed in as `u2giants`. The Supabase connector reads the live database; use it read only.
- Server: `ssh ai@hetz`, read-only checks. Changes go through u2giants/ansible.
- Albert's Chrome on al8960ofc is signed in to the CRM as an administrator. Use it to save something only with his words for that test.
- 1Password vault `vibe_coding`: `POP CRM live test login - Codex` (cannot save), `POP CRM Supabase Worker Env - hetz /home/ai/.crm-worker.env`, `Coolify API token - popcrm-worker immutable image pin (resource scoped)`. Never print values.
- Private evidence for issue 99 (old values of corrected rows) is in Albert's Dropbox, folder `ai/popcrm/issue-99-misfiled-email-2026-12-24`. Never put its contents on GitHub.
- Local setup and checks: https://github.com/u2giants/popcrm-web/blob/main/docs/development.md. Commit as Albert's verified identity; sign GitHub posts with `$AI_GH_SIGNATURE`.

## 9. Open questions and risks

- The clean day may turn out not clean, or a worker change may slip in before the check: the count then starts again.
- No real meeting had been seen through the new service at the last check (December 26, 2026). A fault there would show only as a missing meeting; it can be brought in with the tested import described on issue 102.
- Whether the way back to the old container survives the switched-off key is unknown; task 0 step 5 answers it.
- Main risk: two chats editing the same file, mostly in `workers/`. The hold and the merge order are the control. The other CRM reviews have their own coordinators.
- Decisions, December 2026: the GitHub issues are the plans' only home (24th); 105 closes on the shared list, without phase 2 (24th); the timer jobs move only after a full clean day (24th, Q107).
