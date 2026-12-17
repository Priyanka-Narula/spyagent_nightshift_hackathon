# omega-nightshift

Two Omega agents that look after a repository overnight.

| Agent | What it does |
| --- | --- |
| **Scout** | Finds outdated npm dependencies, open GitHub issues and open SonarQube Cloud issues, and queues one task for each in `runs/state.json`. |
| **Fixer** | Takes one task at a time: clones, branches, fixes, tests, analyses the branch, checks the Quality Gate, and opens a pull request only if the gate is `OK`. |

Dependency updates are applied directly with `npm install`. GitHub and SonarQube issues are handed to a headless [Tirion](https://github.com/tirioncode/tirion) run.

## Setup

You need Node.js 22.18 or later, Git, and a `tirion` that is installed and signed in. Nothing here installs global packages.

```sh
source .venv/bin/activate      # or any Node >= 22.18 environment
npm install                    # keep dev dependencies: the SonarQube scanner is one
cp .env.example .env           # then fill it in
npm test                       # offline, uses fakes for every external service
npm run scout                  # queue work only; changes nothing outside runs/
npm run nightshift             # scout, then fix
```

`.env` needs `GITHUB_REPOSITORY`, `GITHUB_TOKEN`, `SONAR_TOKEN`, `SONAR_ORGANIZATION` and `SONAR_PROJECT_KEY`. Without them the Scout skips the sources it cannot reach and the Fixer does not run.

### SonarQube Cloud

- Turn **Automatic Analysis** off for the project; the Fixer uploads its own analyses.
- Set a **new code definition**. A gate that reports `NONE` blocks the task, the same as `ERROR`.
- The Fixer analyses its branch before there is a pull request, so your plan has to allow branch analysis.
- On its first run the scanner downloads its engine and a Java runtime into `~/.sonar`.

## Commands

| Command | Effect |
| --- | --- |
| `npm run nightshift` | Scout, then Fixer |
| `npm run scout` / `npm run fix` | One agent only |
| `npm run report` | Rewrite `runs/morning-report.md` from the saved state |
| `npm run nightshift -- approve <task id>` | Queue a waiting, blocked or failed task again |

Exit code `0` means the run finished, `2` that some task failed or is still unfinished, `1` that the run stopped early.

## Schedule it

```cron
0 2 * * * cd /path/to/this/folder && .venv/bin/node src/cli.js >> runs/cron.log 2>&1
0 5 * * * cd /path/to/this/folder && .venv/bin/node src/cli.js fix >> runs/cron.log 2>&1
```

The second line picks up anything a crash or an outage interrupted. Cron has a short `PATH`, so set `TIRION_COMMAND` to an absolute path. Run once by hand first so that `runs/` exists.

## Resuming after a crash

Each agent is an Omega workflow with one step per superstep, and the checkpoint is written to disk before the next step starts. A restarted process skips finished steps. The step that was running when the process died runs again, so every step is safe to repeat:

- `prepare_workspace` clones afresh, and `apply_fix` resets the work directory first.
- `push_branch` pushes only the commit that was analysed.
- `open_pr` reuses an open pull request for the branch.

Fixer steps: `prepare_workspace`, `apply_fix`, `commit_changes`, `run_tests`, `sonar_analysis`, `quality_gate`, `push_branch`, `open_pr`. A step that throws is retried from that step on the next run, up to `MAX_ATTEMPTS`.

## Files in `runs/`

| Path | Content |
| --- | --- |
| `morning-report.md` | Summary of the last run |
| `<time>-<pid>.log` | One timestamped JSON line per step |
| `state.json` | Tasks and checkpoints |
| `memory.json` | What happened on earlier attempts, given to Tirion on a retry |
| `work/<task>` | The clone for a task; kept when the task is blocked or unfinished |

## Safety

- A task is blocked if its tests or coverage command fails, it edits SonarQube configuration, or it adds a comment that suppresses analysis.
- Issues from people outside the repository wait for `approve`, unless they carry the `nightshift` label.
- GitHub and SonarQube tokens are removed from the environment of Tirion, and they and other secrets from that of the tests.
- That is not a sandbox. Tests of a fixed branch run as your user and can read your files, `.env` included. Use narrowly scoped tokens.

## How it uses Omega

| Package | Use |
| --- | --- |
| `@future-agi/omega-core` | Checkpointed workflows, after [cookbook 39](https://github.com/future-agi/omega/tree/main/examples/cookbook/39-crash-safe-workflow) |
| `@future-agi/omega-sdk` | The two agent definitions |
| `@future-agi/omega-memory` | Per-task memory across nights |

The schedule follows [cookbook 41](https://github.com/future-agi/omega/tree/main/examples/cookbook/41-nightly-scheduled-agent) in using cron, but calls this project directly because the `omega` CLI is not installed. All three packages are pinned to the same exact version, because they depend on each other by exact version. The Scout still queues one update task per package, so upgrade them together by hand.

## Development

```sh
npm test            # node:test, offline
npm run coverage    # writes coverage/lcov.info, fails under 80% of lines
npm run lint        # ESLint with SonarSource's JavaScript rules
```

Loading Omega from a Windows drive under WSL takes around 45 seconds per process, which is most of the test run there.
