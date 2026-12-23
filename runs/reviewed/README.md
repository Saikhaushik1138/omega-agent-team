# Reading the Night Shift evidence

[Project home](../../README.md) · [Continuous log](baseline.jsonl) · [Supervisor clocks](../../docs/evidence/timing.json) · [Expanded log](../../docs/evidence/operator.jsonl) · [Restart events](../../docs/evidence/restart.jsonl)

**For the six consecutive hours, open [baseline.jsonl](baseline.jsonl).** December 20, 2026, 05:57:04–11:57:17 UTC. The three-agent controller scheduled 347 trials with zero resumes and zero excluded gaps. The longest interval from the end of one trial to the start of the next was 60.138 seconds.

## Check it locally

From the repository root, after `npm ci --ignore-scripts`, run the [evidence reader](../../docs/verify.mjs).

```sh
node docs/verify.mjs
```

It checks the local scan digest, recomputes the original capacity choices and forecasts, checks the proposed settings against what the operator applied, and follows a restart across a saved checkpoint. It runs the [Omega handoff](../../docs/architecture.md#when-omega-asks-tirion-for-advice) twice with a saved response, including a blocked-gate experiment. Everything runs offline.

The last line is an **in-memory experiment**. The reader takes the recorded 70 ms surge replay as a control, looks up a fresh synthetic batch and subtracts one mark from one returned transcript. With response time held constant, the real comparison catches the mismatch and the decision switches from keep to reject. The experiment writes no run records.

## 1. Continuous Omega run

The first workflow used a local HTTP worker and 24 fictional records. The observer ran a serial baseline and a burst, recovery selected capacity, and the verifier repeated the burst. One JSON object per line gives the cycle, concurrency, three measurement sets, verdict and timestamps for all five Omega nodes including input and output.

In the [first trial’s event extract](../../docs/evidence/first-trial.jsonl), the observer recorded a 40 ms serial p95 and a 292 ms burst at 05:57:06.595 UTC. The queue reached seven, with a 254 ms wait. Recovery selected four slots at 05:57:06.705. At 05:57:06.952 the verifier recorded 76 ms and 24 matches. The original workflow required a strict speed improvement. The later SQLite workflow raised that threshold to 20%. [Agent definitions and handoff](../../src/apex.js#L10-L58)

![All 347 trials by start time. At 12 concurrent requests mean p95 fell from 437 to 112 ms. At two it stayed at 76 ms.](../../docs/continuous-run.png)

| Inspect | What to check |
| --- | --- |
| [First trial](baseline.jsonl#L1) | Eight simultaneous requests. Burst p95 fell from 292 to 76 ms after the change. |
| [Light load](baseline.jsonl#L2) | Two simultaneous requests. The controller left capacity alone. |
| [Flagged trial 245](baseline.jsonl#L245) | The forecast was 220 ms with 30 ms tolerance. The burst reached 271 ms. The verifier measured 76 ms after recovery, and the anomaly stayed in the log. |
| [Final trial](baseline.jsonl#L347) | `elapsedMs` reached 21,608,872 before the last trial. Read the final `steps` array to see it finish. |

The supervisor counts scheduled waits and excludes large clock gaps. The [timing extract](../../docs/evidence/timing.json) preserves the original counters. The [exporter](../../src/evidence.js) checks the private per-trial events, decisions, timing and ordering before writing the shareable rows.

Across 347 trials, all **24,984** responses matched their fixtures (347 × 3 × 24). The operator kept 277 capacity increases and left 70 light-load trials alone. Across the 277 retained changes, mean trial p95 fell from 275 to 76 ms. This controller used local Omega agents and preceded the SQLite and live proposal workflows. [Original summary](baseline.md) · [Reproduction instructions](../../docs/prototype.md)

## 2. Live Tirion proposals and a forced regression

These four manually initiated SQLite drills share one 24-record sample at concurrency eight. Each row includes `patch` (the proposal) and `settings` (what the lab actually tried). In the last row the lab deliberately replaces the healthy proposal with one slot and 85 ms of added delay. This tests whether the verifier will say no.

| [Drill log](drills.jsonl) | Proposal | Before p95 | Candidate p95 | Outcome |
| --- | --- | ---: | ---: | --- |
| [Surge](drills.jsonl#L1) | Fresh | 281 ms | 70 ms | Keep four slots |
| [Slow database](drills.jsonl#L2) | Fresh | 241 ms | 71 ms | Keep delay removal |
| [Stopped child](drills.jsonl#L3) | Fresh | Offline | 71 ms | 24 errors became 24 correct results |
| [Failed fix](drills.jsonl#L4) | Cached | 277 ms | 959 ms | Roll back, then 71 ms on the healthy replay |

The manual drills have `certified: false`. That flag records whether the shift scheduler started a trial. The separate `gate` field records the local quality decision. All four gates passed.

## 3. A restart with work pending

The [event extract](../../docs/evidence/restart.jsonl#L13-L28) follows an isolated live incident. Read the timestamps in order.

| UTC on December 20 | Recorded event |
| --- | --- |
| 12:25:55.645 | A fresh Tirion response proposes four service slots. |
| 12:25:55.696 | The supervisor records the only `candidate.applied` event. |
| 12:25:55.708 | The checkpoint names `verifier` as the next step. |
| 12:25:55.712 | The proof logs the impending SIGKILL. |
| 12:25:57.022 | A new supervisor resumes incident `2026-12-20T12:25:40.637Z`. |
| 12:25:57.288 | The verifier finishes once, with 24 matches. The workflow completes with `keep`. |

The [result for the same incident](../../docs/evidence/restart-result.json) records 279 to 70 ms p95 and 29 to 116 lookups per second. The reader cross-checks the incident ID, applied settings, verdict and replay against the trace. The extract omits process IDs, internal invocation IDs and routine scheduler events. [Run the interruption yourself](../../README.md#stop-the-supervisor-after-the-repair)

## 4. Expanded SQLite operator

[357 recorded decisions](../../docs/evidence/operator.jsonl) cover December 20–21. This later run accumulated **21,601.341 monitored seconds**, including scheduled waits, with one resume and 19 excluded gaps. Every proposal was a cache hit for that diagnosis and source revision. The operator rechecked the gate and measured each candidate.

| Scenario | Trials | What happened |
| --- | ---: | --- |
| Traffic surge | 119 | 118 keeps and one unexpected rollback |
| Slow database | 119 | 119 keeps after removing the injected delay |
| Service crash | 60 | 60 recoveries after stopping the owned child |
| Failed fix | 59 | All 59 deliberately degraded candidates rejected |

All **8,568 candidate lookups** matched. The 60 rollbacks triggered **1,440 additional correct lookups** at healthy defaults. Trials can revisit the same fictional student. Across the 237 kept changes, the mean paired reduction in p95 was 172 ms.

### Why the surge average looks worse

Across all 119 surges, the median of the per-drill p95 values went from 274 to 72 ms. The mean went from 246 to 6,735 ms. Both include [drill 145](../../docs/evidence/operator.jsonl#L145), where the candidate p95 reached 793,087 ms and maximum queue wait reached 792,930 ms. The follow-up measured 95 ms at the same capacity. The log identifies the wait and the failed decision criterion. It leaves the reason for the delay unresolved.

The expanded log contains the operator's original decision rows. `before`, `after` and optional `restored` are batch measurements. `errors` counts unavailable results and `incorrect` counts returned transcripts that differ from the snapshot. Each batch has 24 lookups, so with all 24 returned, p95 is the 23rd fastest. All data comes from a local synthetic workload. [Workload and limits](../../docs/architecture.md#what-the-drill-can-establish)
