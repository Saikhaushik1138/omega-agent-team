# Anatomy of a recovery decision

The question is whether an operator should keep a proposed change. A login succeeding is not enough. The name, grades and marks in each response have to match the expected transcript.

```mermaid
flowchart LR
  Student[Student page] --> HTTP[Loopback gateway]
  Operator[Operator console] --> HTTP
  HTTP --> Queue[Bounded service queue]
  Queue --> Child[Owned Node child]
  Child --> DB[(SQLite)]
  DB --> Batch[Snapshot 24 expected transcripts]
  Batch --> Observe
  subgraph Omega
    Observe --> Diagnose --> Guard --> Engineer --> Recover --> Verify
  end
  Observe --> Queue
  Guard --> SQ[Local SonarQube]
  Engineer --> Tirion
  Recover --> SQ
  Recover --> Queue
  Verify --> Queue
  Verify --> Log[Decision log and handoff]
```

## Why this is useful

In the slow database drill a queue builds up even with four slots free at the start. Adding more slots would mask the symptom. The diagnostic policy prioritizes availability, then data-path delay, then queue depth and wait. The negative control deliberately introduces a bad setting. A verifier that always announces success will fail this test.

## Trust boundaries

- HTTP is limited to IPv4 loopback. Mutations require the matching origin and a custom header. The child receives lookup requests over IPC only. The controller can terminate its own child, never an arbitrary PID.
- Both reads use the same seeded database. Equality catches a swapped response, missing mark or transport failure. A shared source defect could still affect both reads. Independent tests exercise fixture identities, pass rules and grade boundaries.
- The simulation is an operator tool for fictional data. It has no multi-user permissions or public network deployment. Keep it on the local machine.
- A shift is bound to local quality checks. Omega reads the current local quality gate before proposing and again before applying. Credentials are private. Config proposals are limited to three typed fields. Code review suggestions require manual review.
- A successful change is retained as a recommendation. The lab resets at the end of each drill. A real operator would need a separate rollout and authorization process.

## Standby and restart

Each trial has a numbered private folder. The shift only advances the trial number after it records a completed decision. During the trial, each Omega checkpoint replaces the previous file via atomic rename. On restart the supervisor restores the last checkpoint, recreates worker capacity and executes the next pending step. It cannot guarantee exactly-once delivery for arbitrary external side effects. Here the setting is idempotent, and the pull-the-plug demo checks that one completed change is followed by one verification.

A paused shift finishes its current drill. Sleep gaps longer than 20 seconds are excluded. Under 2 GiB free space, supervisor RSS over 1 GiB, an invalid patch, a failed quality check or a bad replay stops automatic progression. Inspect the incident history before retrying. The earlier baseline has its own logs and state.

## Real build feedback

Tirion generated the initial synthetic fixture and the incident acceptance policy in src/triage.js. During this build local SonarQube rejected eight new findings. The Omega review workflow fetched the affected lines, sent them to Tirion for proposed replacements and saved the suggestions for inspection. The reviewed changes include an explicit offline guard in the queue pump, deterministic file ordering, an initial CPU accumulator, populated dialog headings and handled browser promises. The same local gate was rerun. No thresholds were lowered. This is distinct from the Cloud check on the default branch.
