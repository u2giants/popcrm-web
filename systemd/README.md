---
summary: Ownership of the five CRM worker timers, service units, and launcher.
kind: ops
status: current
read-when: changing CRM worker schedules or locating their service units
---
# CRM worker timers

This directory owns the five `popcrm-*.timer` units for Outlook ingest, reroute,
contact sync, summaries, and ignore-rule sweeps.

The [`u2giants/ansible` role `popcrm_worker_jobs`](https://github.com/u2giants/ansible/tree/main/roles/popcrm_worker_jobs)
owns the five matching `.service` units and `/usr/local/bin/popcrm-worker-job`.
The launcher runs each job from the released `ghcr.io/u2giants/popcrm-worker`
image currently running in the Coolify app `popcrm-worker`.
