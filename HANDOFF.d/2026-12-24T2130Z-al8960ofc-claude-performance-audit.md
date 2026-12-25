# Handoff — December 2026 performance review: 8 plans filed, none started

Written December 24, 2026, by Claude (chat 05880753, al8960ofc). Repository `u2giants/popcrm-web` (PUBLIC), branch `main`, reviewed at `b5db990d`. Delete this file when every issue below is closed.

## 0. BUSINESS DECISIONS ONLY THE OWNER CAN MAKE

None before work starts. Already settled, do not re-ask: on December 24, 2026, Albert asked for a coordinator session that gives each fix its own nested Opus 5.6 low session.

## 1. What this application is

POP CRM is POP Creations' internal customer-relationship tool: a Vite + React single-page app at https://crm.designflow.app, Node background jobs in https://github.com/u2giants/popcrm-web/tree/main/workers, and the shared Supabase database owned by `popcre/shared-db`.

## 2. What we set out to do, and why

Albert asked for a performance review of the codebase (algorithms, repeated work, memory, blocking work, caching, payloads, database queries) with impact, location, reason and fix for each problem, and one implementation plan per problem filed as a GitHub issue.

## 3. Current state — what is true right now

Each issue is the complete plan, with its own STATUS table. A ticked line is live, proven and closed.

- [x] [popcrm-web#118](https://github.com/u2giants/popcrm-web/issues/118) — re-routing repeats lookups per message, about 2.2 million requests in 10 days (High, P1)
- [x] [popcrm-web#119](https://github.com/u2giants/popcrm-web/issues/119) — bulk edits reload every list after each row (Medium, P2)
- [x] [popcrm-web#120](https://github.com/u2giants/popcrm-web/issues/120) — whole contact list downloaded to use a few contacts (Medium, P2)
- [x] [popcre/shared-db#8236](https://github.com/popcre/shared-db/issues/8236) — Email Routing page query cannot use its index (Medium, P2)
- [x] [popcrm-web#121](https://github.com/u2giants/popcrm-web/issues/121) — database syncs trigger releases and full re-downloads (Medium, P2)
- [x] [popcrm-web#122](https://github.com/u2giants/popcrm-web/issues/122) — Outlook duplicate check reads the whole email table (Low, P3)
- [ ] [popcrm-web#123](https://github.com/u2giants/popcrm-web/issues/123) — nightly contact sync rewrites unchanged domains; "Last seen" is wrong (Low, P3)
- [ ] [popcrm-web#124](https://github.com/u2giants/popcrm-web/issues/124) — Email Routing recounts all email every 45 seconds (Low, P3)

Slow access-rule checks already had a plan, [popcre/shared-db#8160](https://github.com/popcre/shared-db/issues/8160). CRM timings were added there as a comment instead of filing a duplicate.

## 4. Everything we tried that did NOT work

- Planning a query as a signed-in user: the read-only database login may not switch role. Access-rule cost is therefore inferred from timings.
- Measuring the contact download size: that login sees no contact rows.
- The obvious index fix for #8236 (match the order only): tested by query plan, it reads all 28,305 emails for the nearly empty tab. The plan uses extra partial indexes instead.

## 5. Root causes and key findings

Lookups written for one record were reused inside whole-table jobs, and list refreshes are tied to single-row saves. Reviewed and found sound: compression, on-demand loading of the Excel and chart libraries, timer and subscription clean-up, and command search.

## 6. Exact next steps

One coordinator, one nested session per issue. The four lanes can run side by side; inside a lane, one issue at a time, because they edit the same files.

1. **Background jobs** (worker file): [#118](https://github.com/u2giants/popcrm-web/issues/118), then [#122](https://github.com/u2giants/popcrm-web/issues/122), then [#123](https://github.com/u2giants/popcrm-web/issues/123).
2. **Screens** (`queries.ts`, `realtime.ts`, `DataTable.tsx`): [#120](https://github.com/u2giants/popcrm-web/issues/120), then [#119](https://github.com/u2giants/popcrm-web/issues/119), then [#124](https://github.com/u2giants/popcrm-web/issues/124).
3. **Releases** (`deploy.yml`): [#121](https://github.com/u2giants/popcrm-web/issues/121).
4. **Database**: [popcre/shared-db#8236](https://github.com/popcre/shared-db/issues/8236), claimed there first.

**Other reviews filed overlapping plans the same day.** Before each issue, check whether another session is already working on its partner:

| Ours | Theirs | What to do |
|---|---|---|
| [#120](https://github.com/u2giants/popcrm-web/issues/120) | [#105](https://github.com/u2giants/popcrm-web/issues/105) | Same contact downloads. One session reads both, does the work once, records it on both. |
| [#121](https://github.com/u2giants/popcrm-web/issues/121) | [#101](https://github.com/u2giants/popcrm-web/issues/101), [#135](https://github.com/u2giants/popcrm-web/issues/135) | [#101](https://github.com/u2giants/popcrm-web/issues/101) is the same release filter: do it once. [#135](https://github.com/u2giants/popcrm-web/issues/135) edits the same file for a different fault. Read the comment on [#121](https://github.com/u2giants/popcrm-web/issues/121) about where the build label should come from. |
| [#119](https://github.com/u2giants/popcrm-web/issues/119) | [#103](https://github.com/u2giants/popcrm-web/issues/103), [#104](https://github.com/u2giants/popcrm-web/issues/104), [#113](https://github.com/u2giants/popcrm-web/issues/113), [#115](https://github.com/u2giants/popcrm-web/issues/115) | Same refresh rules, save hooks and bulk paths. Agree one refresh helper. |
| [#118](https://github.com/u2giants/popcrm-web/issues/118) | [#99](https://github.com/u2giants/popcrm-web/issues/99), [#112](https://github.com/u2giants/popcrm-web/issues/112), [#133](https://github.com/u2giants/popcrm-web/issues/133), [#106](https://github.com/u2giants/popcrm-web/issues/106) | Same worker file; never edit at the same time. [#106](https://github.com/u2giants/popcrm-web/issues/106) splits that file, so it goes after ours. |
| [#122](https://github.com/u2giants/popcrm-web/issues/122) | [#143](https://github.com/u2giants/popcrm-web/issues/143) | [#143](https://github.com/u2giants/popcrm-web/issues/143) investigates copies of one message with different ids. [#122](https://github.com/u2giants/popcrm-web/issues/122) removes only the redundant check and does not settle that. |
| [#120](https://github.com/u2giants/popcrm-web/issues/120), [#119](https://github.com/u2giants/popcrm-web/issues/119) | [#142](https://github.com/u2giants/popcrm-web/issues/142) | Same query functions, for cancelling old requests. |

## 7. Constraints and gotchas in force

Counts come from database statistics covering December 14, 2026, 5:42 PM EST to December 24. Re-measure before claiming an improvement. No guide says how the worker host's checkout is updated; check its commit before any live proof. This repository is public.

## 8. Access and environment

Section 12 of each issue.

## 9. Open questions and risks

Each issue lists what was not verified. The main ones: the re-routing job's real runtime (#118), requests in a real bulk edit (#119), and whether live email events reach ordinary users (#124).
