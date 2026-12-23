# ApexRelRec

**Mira earned 552 out of 600. When everyone signs in at once, can we shorten the queue and still show her 552?**

ApexRelRec automates the rehearsal an engineer runs before publishing exam results. An Omega team creates a fault, measures it, tries a repair and replays the same 24 student lookups. In live mode Tirion proposes the repair. The verifier checks every transcript against a SQLite snapshot before recommending a change.

[Six-hour run log](runs/reviewed/baseline.jsonl) · [Read the evidence](runs/reviewed/README.md) · [Code review](docs/architecture.md#how-tirion-helped-build-the-verifier) · [Omega handoff](docs/architecture.md#when-omega-asks-tirion-for-advice) · [Restart trace](docs/evidence/restart.jsonl) · [Run with Tirion](demo/README.md)

**Explore the evidence offline.** Download the HTML file and open it in a browser. Change one mark, compare all eight Tirion suggestions with the reviewed code, and inspect individual trials from both runs. [Download the interactive walkthrough](https://github.com/Saikhaushik1138/omega-agent-team/raw/refs/heads/main/docs/evidence.html)

## Why the same repair passed once and failed later

Two traffic surges had eight concurrent lookups, the same cached Tirion proposal and a passing local quality gate. In both, **24 of 24 results matched**. Omega reached different decisions.

| Recorded drill | Before p95 | Four slots p95 | Decision | Healthy replay p95 |
| --- | ---: | ---: | --- | ---: |
| [1](docs/evidence/operator.jsonl#L1) | 289 ms | 70 ms | Keep | — |
| [145](docs/evidence/operator.jsonl#L145) | 284 ms | 793,087 ms | Roll back | 95 ms |

In drill 145, a lookup waited over 13 minutes in the queue. The verifier rejected the recommendation and replayed the batch at healthy defaults. Those defaults already matched the proposed settings. The cause of the stall remains open.

Here p95 is the 95th percentile response time within one batch. A working service must cut p95 by at least 20% with every transcript correct. A stopped service must return all 24 correct results after restart. The lab resets at the end of each drill. [Decision rules](src/triage.js) · [Measurement limits](docs/architecture.md#what-the-drill-can-establish)

## Try it locally

Use macOS or Linux with npm and Node.js 22.18+ on the 22.x line, or Node.js 24+. Run from the repository root. These commands use the local policy and need no model credentials.

```sh
npm ci --ignore-scripts
node docs/verify.mjs
npm run demo
```

**Watch the last line of the evidence check.** Mira’s algorithms mark changes from 95 to 94 in memory. Her total still reads 552, her grade still reads A+ and p95 stays at 70 ms. The full transcript comparison catches the mismatch and rejects the repair. [Run details](runs/reviewed/README.md#check-it-locally)

1. Open the [student portal](http://127.0.0.1:4321/student). Click sample `AR2600001` or enter that ID and 14 March 2005. Check Mira Rao’s six subjects, **552 / 600** and grade **A+**, then download the marksheet.
2. Open the [recovery lab](http://127.0.0.1:4321/#recovery). Choose **Traffic surge** and click **Run drill**. Compare p95, errors and mismatches.
3. Try **Failed fix**. The lab deliberately overrides the proposed settings with a slower configuration. Look for **rollback** and the third measurement after restoration. **Service crash** stops the actual local child process. **Slow database** adds an 85 ms delay around its reads.

The demo serves 10,000 fictional students and 60,000 marks on loopback. **Administration** can withdraw, schedule or republish results. Use **Publish now** if a previous session left them hidden. A fresh demo shows an unverified gate. [Live setup and verification](demo/README.md)

![Recovery lab showing a recorded traffic surge, latency before and after, errors, mismatches and the Tirion proposal](docs/recovery.png)

## Stop the supervisor after the repair

Run these commands **separately**. The first saves a checkpoint and sends SIGKILL to its own isolated supervisor. Expect a nonzero exit.

```sh
npm run proof -- interrupt
```

```sh
npm run proof -- resume
```

Compare the printed run IDs. The next step should be `verifier`. The proof checks for one recorded application, one completed verification and 24 correct results. An unfinished proof is protected. Use `resume` to finish it. [Recorded interruption](docs/evidence/restart.jsonl#L17-L23) · [Proof implementation](src/proof.js)

## How the agents work together

| Console role | Omega steps | Output |
| --- | --- | --- |
| SurgeSentinel | `observer` → `diagnostician` | A measured batch and a diagnosis. A slow read takes priority over a growing queue. |
| NightWatch | `nightwatch` | A local release decision tied to the checked source, tests, dependency audit and SonarQube status. |
| DevResurrect | `engineer` → `recovery` | A validated three-field proposal, a second gate check and a checkpoint with the applied settings. |
| Verifier | `verifier` | A keep, restore or rollback decision backed by a replay. Rejections trigger another measurement. |

Omega runs the six steps using local providers. The live engineer calls the Tirion CLI the first time it sees a diagnosis on a given build. Later drills can reuse the settings, but each one has to pass a new replay. [Follow a live incident](docs/architecture.md#follow-a-live-repair)

During development, a separate Omega workflow sent eight local SonarQube findings and their source lines to Tirion. Five suggested lines went in verbatim. Three were adapted, including two that surface errors in the UI. The next local scan passed with zero open issues. [Eight proposed edits](docs/evidence/review.json) · [Reviewed code](docs/architecture.md#how-tirion-helped-build-the-verifier) · [Local rescan](docs/evidence/gate.txt)

**December 23 local SonarQube rescan** · 3,472 lines of code, 89.3% overall coverage, 88.3% new-code coverage and zero open issues. All three local gate conditions passed. The evidence reader compares the source digest with the [worker rescan](docs/evidence/worker-scan.json). The offline walkthrough shows the [earlier December 23 scan](docs/evidence/local-scan.json) alongside the December 20 code review. [Cloud and local checks](docs/architecture.md#which-code-passed-the-gate)

## What ran during Night Shift

The original workflow tried five levels of concurrency. At 12 simultaneous lookups, mean batch p95 fell from **437 to 112 ms**. At two, the agents left capacity alone. The chart includes every trial, including the slowdown flagged at [trial 245](runs/reviewed/baseline.jsonl#L245).

![Six continuous hours of burst and replay timings across 347 trials. The controller kept one slot at low load and reduced latency at higher loads.](docs/continuous-run.png)

| Evidence | What it demonstrates |
| --- | --- |
| [Continuous six-hour log](runs/reviewed/baseline.jsonl) | On December 20, the original three-agent workflow completed 347 trials in 6 h 00 m 08 s of monitored time, with zero resumes and zero excluded gaps. Each line includes the Omega step times. |
| [Four live drills](runs/reviewed/drills.jsonl) | Three fresh Tirion proposals and one cached proposal. The deliberately degraded configuration was rejected even though every transcript matched. |
| [Expanded SQLite run](docs/evidence/operator.jsonl) | 357 drills, 8,568 correct candidate lookups, 60 process recoveries and 60 rollbacks. All proposals came from the Tirion cache. This run accumulated six monitored hours across one resume and 19 excluded gaps. |

[Check the measurements](runs/reviewed/README.md) · [Reproduce the original workload](docs/prototype.md) · [SonarQube Cloud on main](https://sonarcloud.io/dashboard?id=Saikhaushik1138_omega-agent-team&branch=main)

### Build credits

Tirion generated the original fixture and the diagnosis and acceptance rules, proposed fixes for SonarQube findings, and wrote the live demo launcher and handoff workflow. Codex contributed substantial implementation, integration, testing, troubleshooting, demo preparation and documentation. The project uses Future AGI Omega 1.7.0. The earlier daily notes example is available through `npm start`.

Released under the [MIT License](LICENSE).
