# How ApexRelRec decides whether to keep a repair

[Project home](../README.md) · [Recorded runs](../runs/reviewed/README.md) · [Live setup](../demo/README.md)

The operator has two questions to answer before results day. **Is this build fit to test?** NightWatch checks the build and the proposed settings. **Did this repair help the student?** The verifier replays the same registrations through the same service and compares every returned transcript.

## How Tirion helped build the verifier

Tirion generated the [first fixture](../src/fixture.js) and the [triage module](../src/triage.js). The latter contains two decisions we can test directly. Read latency takes priority over queue depth when diagnosing a slowdown. A single incorrect result vetoes an otherwise fast repair. [Tests of both boundaries](../test/incident.test.js)

The saved Tirion outputs matched the source files byte for byte, 1,451 bytes for the fixture and 1,097 for triage. The CLI excerpts retain the completion details with session IDs removed. [Build excerpts](evidence/tirion-build.txt)

Tirion also took part in a real code review. A local SonarQube scan failed. Omega's `nightwatch-review` workflow collected eight findings, paired them with the affected lines and invoked `tirion --prompt`. It checked the proposed file and line against the findings and saved eight suggestions. A person could then review each suggestion before the next scan. The local rescan passed with zero open issues.

| Finding | Tirion suggestion | Reviewed implementation |
| --- | --- | --- |
| S2189 · queue loop checked a flag that never changed inside it | Break when the worker is offline | [Exit before entering the loop](../src/desk.js#L32-L35) |
| S2871 · ordering of files used in the release digest | Supply a comparison function | [Sort with an explicit locale](../src/nightwatch.js#L15-L25) |
| S6959 · CPU counter reduction lacked a starting value | Start the accumulator at zero | [Initialize both sums](../src/operator.js#L11-L15) |
| S9383 · three browser calls could drop rejections | Add error handlers | [Show refresh failure in the console](../src/web/console.js#L420-L424), [catch publication errors](../src/web/student.js#L135) and [show lookup errors to the student](../src/web/student.js#L212-L214) |
| S6850 · two initially empty headings | Give each heading accessible text | [Confirmation dialog](../src/web/index.html#L157) and [student result](../src/web/student.html#L139) |

[Omega review workflow](../src/review.js) · [Original lines and all eight proposals](evidence/review.json) · [Scanner, review and rescan excerpts](evidence/gate.txt)

The sort, accumulator, both headings and publication handler match Tirion’s proposals exactly. Three edits changed in review. The offline check moved ahead of the loop, and the two remaining handlers show errors where operators and students can see them.

### Which code passed the gate?

The December 20 rescan covers [build 99f61d3](https://github.com/Saikhaushik1138/omega-agent-team/commit/99f61d3d1dcfb0193a9a7183faeb9b7e3730d406). On December 23 the local server analyzed the updated working tree, including the interface changes. It indexed 47 files and measured 3,454 lines of code. Overall coverage was 89.2%. The scanner reported missing Git line history on five uncommitted UI files. [Local scan extract](evidence/local-scan.json)

| New code | Required | Measured |
| --- | ---: | ---: |
| Coverage | At least 80% | 88.2% |
| Duplicated lines | At most 3% | 0.0% |
| New issues | 0 | 0 |

The [Cloud check on build 5fa892d](https://github.com/Saikhaushik1138/omega-agent-team/commit/5fa892d9f4fb4af547f252040c0d7a5c4c2fbf74/checks) failed the new-code security requirement. The SQLite worker took a database path from the command line. It now accepts only a supervisor-selected database ID. The evidence page restricts its script and stylesheet to their exact hashes and includes text in all five dynamic headings before JavaScript runs.

The [local rescan at 22:01 IST](evidence/worker-scan.json) measured 3,472 lines, 89.3% overall coverage, 88.3% new-code coverage and zero open issues. The scanner reported missing Git line history on the five modified source and test files. It scans `src` and `test`. The [browser checks](../test/browser.mjs) separately verify the offline HTML, its content security policy and the interactive views. Check [SonarQube Cloud on main](https://sonarcloud.io/dashboard?id=Saikhaushik1138_omega-agent-team&branch=main) for the independent Cloud result.

The evidence reader compares the working tree with the digest recorded for the rescan. It covers the application, tests, package files, lint and scanner settings. Demo helpers have separate tests. The timed operator also requires a fresh dependency audit.

## Follow a live repair

In the [slow database drill](../runs/reviewed/drills.jsonl#L2), the queue peaked at four and the longest wait was 120 ms. The service already had four slots. A read took up to 87 ms, which exceeded the 40 ms diagnosis threshold. The agent chose to remove the injected delay. The replay fell from **241 to 71 ms p95** with all 24 transcripts intact.

```mermaid
sequenceDiagram
    participant S as SurgeSentinel
    participant N as NightWatch
    participant Q as Local SonarQube
    participant D as DevResurrect
    participant T as Tirion CLI
    participant V as Verifier
    S->>N: Measured batch and diagnosis
    N->>Q: Check current gate on a verified build
    Q-->>N: Passed
    N->>D: Diagnosis, metrics and gate
    alt New revision or diagnosis
        D->>T: Ask for three JSON fields
        T-->>D: Proposed settings
    else Cache hit
        D->>D: Load previous proposal
    end
    D->>D: Validate fields and values
    D->>Q: Recheck gate through NightWatch
    Q-->>D: Passed
    D->>V: Apply locally and checkpoint
    V->>V: Replay and compare all 24 transcripts
    alt Rejected
        V->>V: Reset to healthy defaults and measure again
    end
```

### What crosses each boundary

1. **Observation.** The supervisor snapshots 24 expected results directly from SQLite. The worker answers the same batch through a bounded queue. The observer measures latency, depth, wait, availability and transcript mismatches. [Batch and comparison](../src/desk.js#L120-L143)
2. **Diagnosis.** The local policy checks for an outage, then a read at or above 40 ms, then queue depth of at least two and wait of at least 30 ms. An unsupported diagnosis stops the drill. [Decision order](../src/triage.js#L8-L23)
3. **Quality.** A timed drill needs a passing test suite, dependency audit and local SonarQube result tied to the current source digest. Results expire after 12 hours. A live gate failure blocks the change. [NightWatch](../src/nightwatch.js)
4. **Proposal.** A new live request carries the symptom, gate and aggregate measurements. The CLI must return exactly `workers`, `delayMs` and `restart`. Policy permits four slots, zero injected delay and a restart only for a crash. The cache key combines the digest and diagnosis. Cached proposals pass through the same validator. [Prompt and allowlist](../src/nightwatch.js#L114-L148)
5. **Recovery.** The agent checks the gate again, applies the settings and starts the owned worker if needed. Only the negative control substitutes a slower configuration after proposal validation. [Applied settings](../src/incident.js#L53-L65)
6. **Verification.** The verifier re-creates the desired state if necessary, repeats the batch and decides. A rejection triggers a replay at healthy defaults. The timed operator halts on invalid evidence, including an incorrect candidate or unsuccessful restoration. [Replay](../src/incident.js#L66-L82) · [Shift validation](../src/journal.js#L12-L24)

## When Omega asks Tirion for advice

At 17:19 UTC on December 20, a second manual session ran all four scenarios. The first three took fresh proposals. In the fourth, the lab deliberately degraded the cached queue repair. The verifier rejected a 948 ms candidate and measured 70 ms after restoration. [Four inputs](evidence/handoff-drills.jsonl)

The [Omega handoff](../demo/handoff.mjs) checks each scenario exactly once, a passing gate, the diagnosis, the verdict and full replay accuracy. At least one proposal has to be fresh. It passes seven fields per drill to Tirion, including the three timings and the correct-result count. The saved recommendation reads as follows. [Validated summaries and response](evidence/handoff.json)

> Before results day, run a fresh rollback test to confirm that undoing a slow change restores speed and keeps results correct.

Run `node docs/verify.mjs` to repeat the handoff offline. The actual Omega runner passes its computed summaries to an adapter that checks every field before returning the saved response. The reader then blocks one gate on an in-memory copy. The workflow must stop before invoking the adapter. [Replay and rejection checks](verify.mjs)

## How Omega survives the interruption

The [workflow builder](../src/apex.js#L36-L58) turns each action into an Omega SDK agent step with a local provider. Each step reads the previous node's JSON. [AgentWorkflowRunner](../src/incident.js#L86-L126) runs the graph under a per-incident file lock. On each checkpoint the supervisor writes a new file, flushes it and [renames it into place](../src/store.js#L5-L9).

The [proof](../src/proof.js#L44-L80) sends SIGKILL only after reading back a checkpoint with `recovery` complete and `verifier` pending. The new process calls `runner.resume` with the saved checkpoint and incident ID. Omega can assign a new invocation ID. The incident ID stays the same.

On resume the verifier sets the saved capacity and starts the worker if necessary. Setting capacity to four twice still leaves four slots. The proof counts one application decision and one completed verification across the two processes. It covers the interruption immediately after the saved recovery checkpoint. [Recorded sequence](evidence/restart.jsonl#L17-L23)

## What the drill can establish

- **Worker startup.** The [supervisor](../src/desk.js#L56-L64) chooses the working directory and sends a database ID. The [worker](../src/desk-worker.js#L4-L10) requires an IPC connection, accepts no command-line arguments and looks up a fixed filename before opening SQLite. [Startup checks](../test/desk.test.js#L30-L48)
- **Data integrity.** The comparison covers the full returned object, including identity, individual marks, grades, total and pass status. Both paths share the seeded database and transcript logic, so a shared source defect could affect both. [Independent fixture and grading tests](../test/academy.test.js)
- **Workload.** SQLite reads, the queue and the child process are real. The worker adds a fixed 32 ms service cost. The slow-path exercise adds another 85 ms. A slot means one in-flight lookup in the owned service. These timings describe the local machine and the injected workload. [Worker](../src/desk-worker.js)
- **Scope.** The portal binds to IPv4 loopback. The controller targets its own child over IPC and accepts at most 48 queued requests. The synthetic registration and date-of-birth lookup is for demonstration. A keep verdict is a recommendation. Every drill resets the lab. [HTTP boundary](../src/studio.js) · [Queue](../src/desk.js)
- **Unattended operation.** The scheduler rotates four scenarios at concurrency 4, 6, 8 or 12, waits about a minute between drills and excludes long gaps. Free disk below 2 GiB or supervisor memory above 1 GiB stops the shift. [Scheduler](../src/journal.js) · [Clock accounting](../src/campaign.js#L14-L17)
