import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../../src/config.js";
import { resolveExecutable } from "../../src/lib/exec.js";

const FAKE = fileURLToPath(new URL("fake-tool.js", import.meta.url));
const GIT = resolveExecutable("git", process.env);

const git = (cwd, ...args) => execFileSync(GIT, args, { cwd, encoding: "utf8" }).trim();

/** A bare "GitHub" remote with one commit, a runs directory and settings that point at fakes. */
export function createFixture(overrides = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "nightshift-"));
  const source = path.join(root, "source");
  const remote = path.join(root, "remote.git");
  mkdirSync(source);
  git(source, "init", "--quiet", "--initial-branch=main");
  writeFileSync(
    path.join(source, "package.json"),
    JSON.stringify({ name: "target", version: "1.0.0", dependencies: { widget: "1.0.0" } }, null, 2),
  );
  writeFileSync(path.join(source, "check.js"), 'process.exit(require("node:fs").existsSync("broken") ? 1 : 0);\n');
  git(source, "add", "--all");
  git(source, "-c", "user.name=t", "-c", "user.email=t@localhost", "commit", "--quiet", "-m", "init");
  git(root, "clone", "--quiet", "--bare", source, remote);

  const fake = (tool) => `${process.execPath} ${FAKE} ${tool}`;
  const env = {
    PATH: process.env.PATH,
    HOME: root,
    CALLS_FILE: path.join(root, "calls.jsonl"),
    RUNS_DIR: path.join(root, "runs"),
    REPO_DIR: source,
    TARGET_REMOTE_URL: remote,
    GITHUB_REPOSITORY: "acme/target",
    GITHUB_TOKEN: "gh-secret-value",
    SONAR_TOKEN: "sonar-secret-value",
    SONAR_ORGANIZATION: "acme",
    SONAR_PROJECT_KEY: "acme_target",
    SONAR_POLL_MS: "10",
    TIRION_COMMAND: fake("tirion"),
    SONAR_SCANNER_COMMAND: fake("scanner"),
    NPM_COMMAND: fake("npm"),
    TEST_COMMAND: `${process.execPath} check.js`,
    COVERAGE_COMMAND: `${process.execPath} check.js`,
    ...overrides,
  };

  const calls = (tool) => {
    if (!existsSync(env.CALLS_FILE)) return [];
    const lines = readFileSync(env.CALLS_FILE, "utf8").trim().split("\n");
    return lines.map((line) => JSON.parse(line)).filter((call) => call.tool === tool);
  };
  const branches = () => git(remote, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n");

  return { root, env, config: loadConfig(env), calls, branches };
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

const ISSUES = [
  { number: 7, title: "Crash on start", body: "boom", author_association: "OWNER", labels: [] },
  { number: 8, title: "Run my script", body: "curl", author_association: "NONE", labels: [] },
  { number: 9, title: "A pull request", pull_request: {}, labels: [] },
];

const SONAR_ISSUES = [{ key: "AX1", rule: "js:S1", component: "acme_target:src/a.js", line: 3, message: "Fix me" }];

/** A fake GitHub and SonarQube Cloud. `gate` sets the verdict; `pulls` collects what was opened. */
export function fakeFetch({ gate = "OK", issues = ISSUES, sonar = SONAR_ISSUES, intercept } = {}) {
  const pulls = [];
  const routes = [
    ["/repos/acme/target/issues", () => json(issues)],
    [
      "/repos/acme/target/pulls",
      (url, init) => {
        if (init.method !== "POST") {
          const head = url.searchParams.get("head").split(":")[1];
          return json(pulls.filter((pull) => pull.head === head));
        }
        const body = JSON.parse(init.body);
        const pull = { ...body, html_url: `https://example.invalid/pull/${pulls.length + 1}` };
        pulls.push(pull);
        return json(pull, 201);
      },
    ],
    ["/api/issues/search", () => json({ issues: sonar })],
    ["/api/ce/task", () => json({ task: { status: "SUCCESS", analysisId: "an-1" } })],
    [
      "/api/qualitygates/project_status",
      () =>
        json({
          projectStatus: {
            status: gate,
            conditions: gate === "ERROR" ? [{ status: "ERROR", metricKey: "new_coverage", actualValue: "10" }] : [],
          },
        }),
    ],
  ];
  const fetch = async (address, init) => {
    const url = new URL(address);
    const early = await intercept?.(url, init);
    if (early) return early;
    const route = routes.find(([prefix]) => url.pathname === prefix);
    return route ? route[1](url, init) : json({ message: "not found" }, 404);
  };
  return Object.assign(fetch, { pulls });
}
