# ApexRelRec

**Can an exam portal recover from a surge without giving anyone the wrong marks?** ApexRelRec rehearses result day against a local SQLite service. Six Omega steps measure symptoms, check a proposed repair and replay the same 24 synthetic records. A faster response with the wrong marks fails verification.

![ApexRelRec recovery lab](docs/recovery.png)

## Try the local demo

Use macOS or Linux, Node 22.18+ on the 22.x line or 24+, and npm. Tested on macOS with Node 26.4. The demo needs no model keys. It binds to loopback and has no external target setting.

```sh
npm ci --ignore-scripts
npm run demo
```

Open [Operations](http://127.0.0.1:4321) and [Student portal](http://127.0.0.1:4321/student). Click a sample student, or use AR2600001 and 14 March 2005. Check six grades, then download the marksheet. All 10,000 identities and 60,000 marks are fictional. The ID and birth-date match demonstrates a lookup and provides no real-world identity assurance. Keep this lab local.

In **Administration**, withdraw or schedule publication, then republish. In **Recovery lab**, run a drill. The demo uses a bounded local policy and shows an unverified gate until checks exist. The live operator uses a separate database, log and process.

| Drill | What actually happens | Acceptance |
| --- | --- | --- |
| Traffic surge | One service slot queues concurrent requests. Try four slots. | At least 20% lower p95 and 24 exact transcripts |
| Service crash | The supervisor stops the child it owns. Requests fail, then the child reopens SQLite. | All 24 lookups must work again |
| Slow database | An 85 ms delay is injected around real reads, then removed. | Recovery must improve p95 and preserve all results |
| Failed fix | A negative control degrades the proposed setting before verification. | Reject the regression and test the restored service |

The load is deliberately small. There is a simulated 32 ms service cost per lookup. The process restart is real. No external site is contacted by the workload. No infrastructure outside this lab is changed. See [the recovery design](docs/architecture.md).

## Pull the plug

Run these commands separately from the repository root. The test uses its own supervisor, port-free IPC, SQLite database and checkpoint. It does not interrupt a running shift.

```sh
npm run proof -- interrupt
# Expected SIGKILL after the recovery checkpoint. A non-zero exit is intentional.
npm run proof -- resume
```

Compare both run IDs. Look for verifier as the next step, one candidate application and 24 correct results. The CLI checks the actual event counts. It refuses to overwrite an unfinished proof. Add `--live` to both commands after a passing local gate to request a Tirion proposal.

## Run the gated operator

1. Install Tirion, sign in and make sure `tirion` is on PATH. Start SonarQube locally at http://127.0.0.1:9000 with project key `omega-agent-team`. Provide a **local** analysis token via SONAR_TOKEN or a private file at ~/.config/nightshift/scan-token. Never use a cloud token here.
2. Run `npx playwright install --only-shell chromium`. Run `npm run quality` for lint, coverage, real HTTP browser tests, npm advisory checks and a local Sonar scan. Use **Run checks** in the UI instead when the operator is already open. The npm audit blocks high and critical advisories. A failed gate blocks automated changes.
3. On a failed scan run `npm run review`. This explicit command sends up to 25 issue descriptions and affected source lines to Tirion through Omega. Review proposals in `runs/review/` before editing. No generated program or patch is automatically executed. Rerun the gate.
4. Run `npm run studio` and open [the command centre](http://127.0.0.1:4320). Keep power connected and the supervisor awake. Publish synthetic results and start the shift. A passing gate is tied to a digest of the source, tests, package files and scanner settings, and expires after 12 hours. Finish edits before the shift.
5. Tirion receives aggregate trial metrics, not student rows. It returns a constrained JSON patch. Each incident class has a per-revision cache, so repeated trials can reuse a reviewed shape. Model usage may consume quota. Omega checks Sonar again before applying the candidate. No auto-merge is configured.

### Shift evidence

The operator rotates four scenarios at concurrency 4, 6, 8 or 12 with roughly a minute between trials. It counts monitored time including those waits. Process downtime and timing gaps over 20 seconds are excluded. Relaunch `npm run studio` after an interruption. Completed trials are not rescheduled. A halted status requires investigation.

Download the report and decision log from the overview. Private runtime files live under `runs/operator/`. Only a **complete** report is final. The project also includes a [previous six-hour baseline](runs/reviewed/baseline.md) with [347 sanitized trial records](runs/reviewed/baseline.jsonl). That earlier workload tested the three-agent prototype, before the SQLite and Tirion enhancements. [Prototype commands](docs/prototype.md) remain available.

### Checks and review

- `npm run check` runs the whole regression suite, including headless Chromium.
- `npm run coverage` runs only the Node coverage suite. `npm run browser` exercises both UIs on a disposable real server.
- The [local Sonar dashboard](http://127.0.0.1:9000/dashboard?id=omega-agent-team) and [SonarQube Cloud](https://sonarcloud.io/dashboard?id=Saikhaushik1138_omega-agent-team) are separate. A local pass does not establish the Cloud gate on main.
- The initial daily notes example is still available via `npm start`.
