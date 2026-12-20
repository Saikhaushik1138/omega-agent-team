# Omega agent team: daily actions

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
