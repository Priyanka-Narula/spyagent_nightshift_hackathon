import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { runNightshift } from "../src/nightshift.js";
import { createFixture, fakeFetch } from "./helpers/fixture.js";

const statuses = (state) => Object.fromEntries(state.tasks().map((task) => [task.id, task.status]));
const onlySonar = { issues: [], env: { DEPENDENCY_IGNORE: "widget" } };

// Limits per test. Loading Omega happens before them, but the child in the kill test has to load it
// again inside its limit, which alone takes most of a minute on a slow mount such as WSL's /mnt.
const QUICK = { timeout: 60_000 };
const WITH_CHILD = { timeout: 180_000 };

test("scouts all three sources and opens a pull request for each passing fix", QUICK, async () => {
  const fixture = createFixture();
  const fetch = fakeFetch();
  const { state } = await runNightshift(fixture.config, { fetch });

  assert.deepEqual(statuses(state), {
    "dependency:widget@2.0.0": "done",
    "github:7": "done",
    "github:8": "needs_approval",
    "sonar:AX1": "done",
  });
  assert.equal(fetch.pulls.length, 3);
  assert.match(fetch.pulls[1].body, /Closes #7/);
  assert.ok(fixture.branches().includes("nightshift/sonar-ax1"));
  assert.equal(fixture.calls("tirion").length, 2, "the dependency update needs no model");

  const runs = fixture.config.runsDir;
  const report = readFileSync(path.join(runs, "morning-report.md"), "utf8");
  assert.match(report, /Pull requests opened \(3\)/);
  assert.match(report, /Waiting for approval \(1\)/);
  const logFile = readdirSync(runs).find((name) => name.endsWith(".log"));
  const log = readFileSync(path.join(runs, logFile), "utf8");
  assert.match(log, /"step":"fixer\[sonar:AX1\]\.quality_gate","message":"finished"/);
  assert.doesNotMatch(log, /secret-value/);
});

for (const verdict of ["ERROR", "NONE"]) {
  test(`a Quality Gate of ${verdict} pushes nothing and opens no pull request`, QUICK, async () => {
    const fixture = createFixture(onlySonar.env);
    const fetch = fakeFetch({ gate: verdict, issues: [] });
    const { state } = await runNightshift(fixture.config, { fetch });

    assert.equal(state.task("sonar:AX1").status, "blocked");
    assert.match(state.task("sonar:AX1").reason, new RegExp(`Quality Gate ${verdict}`));
    assert.equal(fetch.pulls.length, 0);
    assert.deepEqual(fixture.branches(), ["main"]);
  });
}

const blockedFixes = [
  ["break", "blocked", /tests failed/],
  ["suppress", "blocked", /suppression comment/],
  ["nothing", "no_change", /no code change/],
];

for (const [mode, status, reason] of blockedFixes) {
  test(`a fix that would ${mode} never reaches SonarQube`, QUICK, async () => {
    const fixture = createFixture({ ...onlySonar.env, FAKE_TIRION: mode });
    const fetch = fakeFetch({ issues: [] });
    const { state } = await runNightshift(fixture.config, { fetch });

    assert.equal(state.task("sonar:AX1").status, status);
    assert.match(state.task("sonar:AX1").reason, reason);
    assert.equal(fixture.calls("scanner").length, 0);
    assert.equal(fetch.pulls.length, 0);
  });
}

test("a process killed at the gate resumes there without repeating earlier steps", WITH_CHILD, async (t) => {
  const fixture = createFixture(onlySonar.env);
  const marker = path.join(fixture.root, "marker");
  const script = fileURLToPath(new URL("helpers/hang-at-gate.js", import.meta.url));
  const child = spawn(process.execPath, [script], {
    env: { ...fixture.env, ISSUES: "", MARKER_FILE: marker },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve(signal)));
  // Runs on pass, failure and timeout alike; a child left alive would keep the test process open.
  t.after(() => child.kill("SIGKILL"));
  while (!existsSync(marker)) {
    assert.equal(child.exitCode, null, `the child exited before the gate: ${stderr}`);
    await sleep(100, undefined, { signal: t.signal });
  }
  child.kill("SIGKILL");
  assert.equal(await exited, "SIGKILL");

  const fetch = fakeFetch();
  await runNightshift(fixture.config, { command: "fix", fetch });

  const state = JSON.parse(readFileSync(path.join(fixture.config.runsDir, "state.json"), "utf8"));
  const resumed = Object.values(state.tasks).find((task) => task.source === "github" && task.number === 7);
  assert.equal(resumed.status, "done");
  // github:7 was at the gate when killed: its fix and its analysis were not run a second time.
  const forIssue = (call) => call.args.some((arg) => arg.includes("github-7"));
  assert.equal(fixture.calls("tirion").filter(forIssue).length, 1);
  assert.equal(fixture.calls("scanner").filter(forIssue).length, 1);
});

test("a step that throws is retried from that step on the next run, then given up", QUICK, async () => {
  const fixture = createFixture({ ...onlySonar.env, MAX_ATTEMPTS: "2" });
  const failPulls = (url, init) =>
    url.pathname.endsWith("/pulls") && init.method === "POST" ? new Response("down", { status: 503 }) : undefined;
  const broken = fakeFetch({ issues: [], intercept: failPulls });

  const first = await runNightshift(fixture.config, { fetch: broken });
  assert.equal(first.state.task("sonar:AX1").status, "in_progress");

  const working = fakeFetch({ issues: [] });
  const second = await runNightshift(fixture.config, { command: "fix", fetch: working });
  assert.equal(second.state.task("sonar:AX1").status, "done");
  assert.equal(working.pulls.length, 1);
  assert.equal(fixture.calls("tirion").length, 1);
  assert.equal(fixture.calls("scanner").length, 1);

  second.state.approve("sonar:AX1");
  await runNightshift(fixture.config, { command: "fix", fetch: broken });
  const last = await runNightshift(fixture.config, { command: "fix", fetch: broken });
  assert.equal(last.state.task("sonar:AX1").status, "failed");
  assert.match(last.state.task("sonar:AX1").reason, /503/);
});

test("without credentials the Scout reports each gap and the Fixer stays off", QUICK, async () => {
  const fixture = createFixture({ GITHUB_REPOSITORY: "", GITHUB_TOKEN: "", SONAR_TOKEN: "", SONAR_PROJECT_KEY: "" });
  const { state, notes } = await runNightshift(fixture.config, { fetch: fakeFetch() });

  assert.deepEqual(statuses(state), { "dependency:widget@2.0.0": "queued" });
  assert.equal(state.data.scout.results.github.status, "skipped");
  assert.match(notes[0], /no pull request can be opened: set GITHUB_REPOSITORY/);
});

test("a failing source does not stop the others, and closed work is retired", QUICK, async () => {
  const fixture = createFixture();
  const scoutOnly = { command: "scout" };
  await runNightshift(fixture.config, { ...scoutOnly, fetch: fakeFetch() });
  const sonarDown = (url) =>
    url.pathname === "/api/issues/search" ? new Response("no", { status: 500 }) : undefined;
  const { state } = await runNightshift(fixture.config, {
    ...scoutOnly,
    fetch: fakeFetch({ issues: [], intercept: sonarDown }),
  });

  assert.equal(state.data.scout.results.sonar.status, "error");
  assert.equal(state.task("sonar:AX1").status, "queued");
  assert.equal(state.task("github:7").status, "obsolete");
});
