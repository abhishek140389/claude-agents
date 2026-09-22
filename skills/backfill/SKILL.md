---
name: backfill
description: Protocol for any long-running background job — backfill, batch, migration, bulk update, or large scrape. Use whenever a job runs in the background or modifies data in bulk. Triggers: "backfill", "migration", "batch job", "bulk update", "run this in the background", "process all rows". Covers monitoring, pre-run snapshots, and the completion report. Data-modifying jobs get the full protocol; read-only jobs (scrape, analysis) get monitoring only.
---

# Background jobs and backfills

Any background job that modifies data triggers the full protocol. Read-only jobs (scrape, analysis) get the Monitoring section only — skip Snapshot and the diff report.

## 1. Snapshot before touching anything

- Save every row the job will modify to `/tmp/<job-name>/` before it runs. The snapshot is the proof the change is reversible and the baseline for the diff.
- If the snapshot would exceed 100k rows or 100MB: STOP and ask Abhishek for permission before snapshotting. Do not start the job until he answers.

## 2. Monitor — never fire-and-forget

- Post a progress update at least every 5 minutes. Go faster when it earns it: near completion, error spikes, or a job moving fast enough that 5 minutes hides a problem.
- Surface every update two ways: print it live in the session AND append it, timestamped, to `/tmp/<job-name>/progress.log`.
- When creating the log file, print the exact follow command: `tail -f /tmp/<job-name>/progress.log`.
- Update format: event title first (so parallel jobs stay distinguishable), then percent done and ETA, then whatever the context makes useful — rows processed / total, current rate, error count, anomalies.
- Progress percent, rate, and ETA are deterministic. Do not eyeball them in latent space. Write a small monitor script that reads the job's real state (row counts, log tail, checkpoint file) and emits the update. The script is the source of truth; the model's job is to read it and flag what looks wrong.

## 3. Completion report

Every data-modifying job ends with a written report:

- **Verdict:** did it work? State it plainly, with evidence.
- **Gaps:** does it need to be better? No vague "could be improved" — name the specific gap and the fix.
- **Examples table:** concrete before/after examples per category, legible at a glance.
- **Full diff:** complete before/after CSV written to `/tmp/`. Print the exact path in the final report.

Everything for the job (status log, snapshot, report, CSV) lives under `/tmp/<job-name>/`.

Tie the result to a measurable outcome — rows corrected, error rate moved, coverage gained — the same way every other change does.
