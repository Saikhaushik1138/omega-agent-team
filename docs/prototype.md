# ApexRelRec · Result-day reliability rehearsal

Can an exam portal shorten the queue without returning a single wrong result? This local demo runs three deterministic Omega agents against a Node.js worker process. All 24 student records are fictional. No external portal or model credentials are used at runtime. Tirion generated the synthetic fixture module.

Use Node 22.18+ on the 22.x line or Node 24+. On a fresh checkout run `npm ci --ignore-scripts`.

- `npm run dashboard` serves [the dashboard](http://127.0.0.1:4317). Click **Run rehearsal** or try a fixture ID from A1001 through A1024. The lookup previews the fixture directly. Only rehearsal traffic goes through the queue.
- `npm run apex` runs one trial, or resumes an unfinished one. Each completed run produces Markdown and JSONL in the private `runs/apex/` directory.
- `npm run apex -- --interrupt` on a fresh trial exits with code 75 after the recovery checkpoint. Run `npm run apex` to recreate the selected capacity and finish the same trial. The log should show one capacity selection and one resume.
- `npm run check` runs lint, tests and coverage.

## Architecture

The dashboard or CLI acquires a single-run lock. Omega runs observer → recovery → verifier. Each checkpoint is atomically saved to state.json. The portal listens on an ephemeral loopback port and exits on supervisor disconnect.

1. Observer checks 24 IDs serially, then in groups of eight. A simulated 35 ms service time makes the queue visible. It measures p95 latency, throughput, errors, mismatches, peak queue and wait.
2. Recovery checks the baseline and tests four workers if the queue reaches three, wait exceeds 60 ms and burst p95 exceeds normal p95. It replaces only the owned child and verifies its health and capacity.
3. Verifier repeats the same burst. Keeping the change requires lower p95, the same count and zero errors or incorrect results. Otherwise the trial restores one worker. The worker exits at the end. The decision is a recommendation for the next trial.

## Six-hour shift

Run `npm run shift` from the project root on a powered, awake computer. This starts or resumes a single shift. Keep that process open. A second supervisor cannot take over a live run. The dashboard is optional and can be restarted independently. Its shift panel polls every five seconds. Manual rehearsals have separate checkpoints.

Each trial compares serial traffic and a burst at 8, 2, 12, 4 or 6 simultaneous requests, rotating in that order. The same burst is repeated after the recovery decision. Between trials the supervisor waits about one minute, checking its clock, disk space and process memory every ten seconds. The total includes scheduled waits. Gaps over 20 seconds and time between launches are excluded. The final trial begins after at least 21,600 monitored seconds.

After five trials, a local linear regression trained on up to 60 preceding clean observations predicts single-worker burst p95 from concurrency. A slowdown is flagged above the prediction plus the larger of 30 ms or three residual standard deviations. This model is diagnostic only. Recovery still uses measured queue data and verifies the results. No external AI service is called.

### Evidence and recovery

Run `npm run evidence` to check the current shift against per-trial Omega logs. Use `npm run evidence -- --wait` in a separate terminal to wait for a complete shift. The exporter validates trial timing, measurements, decisions and step order. It writes a limited set of fields to `runs/submission/shift.jsonl` and `runs/submission/report.md` only after the six-hour threshold. These checks establish local consistency, not independent certification. Inspect both files before publishing.

- `runs/shift/activity.jsonl` contains a summary per completed trial. Each trial directory holds detailed Omega events, checkpoint state and a Markdown report.
- `runs/shift/morning.md` is refreshed after each trial. Only a report marked **complete** with six hours of supervised time is final.
- After a crash, rerun `npm run shift`. An interrupted trial reuses its saved folder and checkpoint. A halted status requires investigation. Integrity failures, execution failures, under 2 GiB free disk space or supervisor memory above 1 GiB stop the shift. Do not erase evidence to resume.
- Keep runtime directories private. Review the summary log and report before submitting any evidence.



---

## Original example — daily actions

This project defaults to two offline Omega agents. The **extractor** reads a local notes file and identifies open tasks. The **planner** turns that list into a Markdown checklist grouped by priority. Both use local rules, so setup needs no API key.

## Setup

Use Node.js 22.18 or newer on the 22.x line, or Node.js 24 or later, with npm. From the project directory:

```sh
node --version
npm --version
npm ls --depth=0
```

Dependencies are already installed in this workspace. Only for a **new checkout** without `node_modules`, run `npm ci --ignore-scripts` first. The lockfile pins `@future-agi/omega-core`, `@future-agi/omega-sdk`, and `@future-agi/omega-memory` to 1.7.0. Use these public npm names, not the internal package names in the upstream examples.

### Configure local notes

The defaults work without an `.env` file and use the bundled `notes.example.md`. For your own notes, copy the templates without overwriting existing files:

```sh
cp -n .env.example .env
cp -n notes.example.md notes.md
```

Set these values in `.env`:

```dotenv
NOTES_FILE=notes.md
EXTRACTOR_MODEL=local
PLANNER_MODEL=local
```

Use one task per line. The local extractor accepts `TODO:`, `Task:`, Markdown bullets, and unchecked boxes. It ignores checked boxes, duplicate tasks, and unmarked prose. Use `[high]`, `[normal]`, or `[low]` at the start of a task to override keyword-based priority.

```markdown
- [ ] [high] Renew the parking permit
TODO: Email the agenda today
- [ ] Book a room
- [x] Confirm the date
- [ ] [low] Sort reference notes
```

### Optional Gemini settings

Leave both models set to `local` to stay offline. A key by itself does not enable Gemini. To opt in later, set either model to a `gemini:gemini-…` identifier available to your account and provide `GEMINI_API_KEY` locally. See `.env.example` for examples. A live extractor sends notes to Google; a live planner sends the task list. Live requests may incur charges. Never commit the key.

## Verify setup

- `npm run check` runs ESLint with SonarJS recommended rules, then the Node test suite with an 80% line-coverage minimum. It writes `lcov.info`. The tests use temporary files and mock Gemini requests.
- `npm audit` checks the dependency tree against npm's advisory service.
- `npm run sonar` is a separate **server check**. Use it only with your intended SonarQube server. Export `SONAR_HOST_URL` and `SONAR_TOKEN` in the shell or CI secret store, and check the project key in `sonar-project.properties` (`omega-agent-team` by default). The scanner submits analysis and [LCOV coverage](https://docs.sonarsource.com/sonarqube-server/analyzing-source-code/test-coverage/javascript-typescript-test-coverage) and waits for the quality gate. Passing local lint does not establish a server gate result.

Setup does not require launching the workflow or installing a scheduler.

## Run files and privacy

For later use, `npm start` reads `.env` and creates `runs/` on demand. The timestamped `.md` file is the checklist and `.jsonl` contains step events. `checkpoint.json` holds the latest run, including the original notes and agent outputs in plain text. Treat the whole directory as private, including the Omega memory files and their local keys. Git ignores `runs/`, `.env`, and `notes.md`.

The same command resumes unfinished work, even if the source notes changed. Keep the model settings unchanged until that run completes. Repeated invocations after success reuse the result for that UTC day; `npm start -- --new` requests a fresh run after completion.

## References

[Omega](https://github.com/future-agi/omega) cookbook: [39 — crash-safe workflow](https://github.com/future-agi/omega/blob/v1.7.0/examples/cookbook/39-crash-safe-workflow/index.mjs) and [41 — nightly scheduled agent](https://github.com/future-agi/omega/blob/v1.7.0/examples/cookbook/41-nightly-scheduled-agent/index.mjs).
