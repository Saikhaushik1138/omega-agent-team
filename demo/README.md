# Run the recovery lab

[Project home](../README.md) · [How the agents work](../docs/architecture.md) · [Recorded evidence](../runs/reviewed/README.md)

All commands run from the repository root on macOS or Linux. Use Node.js 22.18+ on the 22.x line or Node.js 24+, with npm. For a fresh checkout run `npm ci --ignore-scripts` once.

| Goal | Command | What to expect |
| --- | --- | --- |
| Inspect the recorded runs and change one mark in memory | `node docs/verify.mjs` | Read-only checks of the bundled evidence |
| Try the portal without a model account | `npm run demo` | [Practice console](http://127.0.0.1:4321/#recovery) with a local proposal policy |
| Test an interrupted workflow | [Run the two proof commands](../README.md#stop-the-supervisor-after-the-repair) | One decision, a checkpoint and a new supervisor |
| Ask Tirion for fresh proposals | `node demo/live.mjs` | [Interactive console](http://127.0.0.1:4322/#recovery) after the local gate passes |
| Run four live drills and request advice | `node demo/live.mjs --auto` | Temporary loopback port, printed progress, then exit |
| Start or reopen the timed operator | `npm run studio` | [Operator console](http://127.0.0.1:4320) with persistent shift state |

## Prepare the live modes

1. Install and sign in to the [Tirion CLI](https://github.com/tirioncode/tirion). Ensure `tirion` is on the shell's PATH. Fresh proposals and advice can consume model credits.
2. Start a local SonarQube server at [127.0.0.1:9000](http://127.0.0.1:9000/dashboard?id=omega-agent-team) with project key `omega-agent-team`. Provide a **local server** analysis token through `SONAR_TOKEN` or the private file `~/.config/nightshift/scan-token`. Keep credentials outside the repository.
3. Install the test browser and check the application. The scanner waits for the local quality gate.

```sh
npx playwright install --only-shell chromium
npm run quality
```

The quality command runs ESLint, Node coverage, Chromium tests, the dependency audit and a local SonarQube scan. High or critical advisories block the gate. If the operator is already running, use **Administration → Run checks** so its in-memory status updates. A source digest change or a result older than 12 hours requires fresh checks.

If the scan identifies issues, `npm run review` explicitly hands up to 25 local findings and affected source lines to Tirion through Omega. Inspect `runs/review/`, apply reviewed edits and repeat the checks. [Example findings and fixes](../docs/architecture.md#how-tirion-helped-build-the-verifier)

## Walk through one live session

Run `node demo/live.mjs` and use the printed URL. Each launch creates a private directory with a fresh database, log and empty proposal cache. Keep the terminal open and stop it with Ctrl+C.

1. Open **Student portal**, pick a sample and download the marksheet. In **Administration**, check the local test, dependency and SonarQube results.
2. In **Recovery lab**, run **Traffic surge**, **Slow database** and **Service crash** in order. Each has a distinct diagnosis. Read the proposal source and the verifier's counts.
3. Run **Failed fix**. The queue proposal can now come from cache. The lab injects a regression after the proposal. Compare the candidate and restored timings. Every drill ends at healthy defaults.

For the automated version, run `node demo/live.mjs --auto`. The launcher writes `drills.jsonl` and `handoff.json` in the printed directory. The handoff checks all four scenarios and requires at least one fresh proposal. Tirion receives validated numerical summaries and labels. Its one-sentence advice goes to the operator for review. These manual sessions are independent of the timed shift.

For live checkpoint recovery, run `npm run proof -- interrupt --live` and then `npm run proof -- resume --live` as separate commands. The proof has its own database, proposal cache and supervisor. Check the printed proposal source. An unverified local gate selects sandbox mode.

## Run a six-hour shift

From a fresh checkout with a passing gate, run `npm run studio`. Open [Overview](http://127.0.0.1:4320), confirm results are published and choose **Start six-hour shift**. Leave the supervisor awake and powered, with the local SonarQube service available. Use the separate practice console for demonstrations.

The supervisor cycles through scenarios, keeps checkpoints and counts scheduled waits. If the process exits, relaunch `npm run studio` to reopen its saved state. A paused shift has a resume control. A halted shift requires inspection of the incident timeline. A completed shift keeps its evidence. Use an independent checkout for a new run.

Download **Run log** from Overview. Check its timestamps, gaps and resume count before describing a run as continuous. Runtime state under `runs/operator/` includes private databases, proposals and checkpoints. Share only reviewed exports. [Earlier three-agent workload](../docs/prototype.md)

## Check individual parts

| Command | Coverage |
| --- | --- |
| `npm run check` | Application lint, Node coverage and browser suite |
| `npm run coverage` | Node tests and 80% line-coverage threshold |
| `npm run browser` | Both interfaces on a disposable local server |
| `node --test demo/handoff.test.mjs` | Offline handoff, missing evidence, duplicated rows and invalid advice |
| `./node_modules/.bin/eslint demo/*.mjs docs/verify.mjs` | Demo helpers and evidence reader |

Cloud analysis for the GitHub default branch has its own [SonarQube Cloud project](https://sonarcloud.io/dashboard?id=Saikhaushik1138_omega-agent-team&branch=main).
