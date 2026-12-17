import { appendFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { githubClient } from "../clients/github.js";
import { fixer } from "../omega/team.js";
import { runSteps } from "../omega/workflow.js";
import { askTirion, updateDependency } from "./apply.js";
import { gitIn } from "./git.js";
import { analyzeBranch, checkQualityGate, tamperingReason, testFailure } from "./verify.js";

const AUTHOR = ["-c", "user.name=Nightshift Fixer", "-c", "user.email=nightshift@localhost"];

export function slug(id) {
  const safe = id.toLowerCase().replaceAll(/[^a-z0-9_-]/g, "-");
  return safe.slice(0, 80);
}

export const branchFor = (id) => `nightshift/${slug(id)}`;

const block = (task, reason, status = "blocked") => {
  task.outcome = { status, reason };
  return reason;
};

async function prepareWorkspace({ config, dir, branch, task }) {
  // Always a fresh clone: this step runs again only if it never completed.
  rmSync(dir, { recursive: true, force: true });
  const git = gitIn(config, path.dirname(dir));
  await git("clone", "--quiet", "--branch", config.baseBranch, config.remoteUrl, dir);
  const inside = gitIn(config, dir);
  await inside("checkout", "--quiet", "-B", branch);
  appendFileSync(path.join(dir, ".git", "info", "exclude"), "\nnode_modules/\ncoverage/\n.scannerwork/\n");
  task.data.baseSha = await inside("rev-parse", "HEAD");
}

async function applyFix({ config, dir, branch, task, git, memory }) {
  await git("checkout", "--quiet", "-f", branch);
  await git("reset", "--quiet", "--hard", task.data.baseSha);
  await git("clean", "--quiet", "-fd");
  if (task.source === "dependency") {
    const reason = await updateDependency({ config, task, dir });
    return reason && block(task, reason);
  }
  const promptFile = path.join(config.runsDir, "prompts", `${slug(task.id)}.md`);
  await askTirion({ config, task, dir, promptFile, notes: await memory.recall(task.id) });
  return undefined;
}

async function commitChanges({ branch, task, git }) {
  const current = await git("symbolic-ref", "--short", "HEAD");
  if (current !== branch) throw new Error(`the fix left the work directory on ${current}, not ${branch}`);
  await git("add", "--all");
  if (await git("status", "--porcelain")) {
    await git(...AUTHOR, "commit", "--quiet", "-m", `nightshift: ${task.title}`.slice(0, 72));
  }
  if (!(await git("diff", "--name-only", task.data.baseSha, "HEAD"))) {
    return block(task, "no code change was produced", "no_change");
  }
  const tampered = await tamperingReason(git, task.data.baseSha);
  if (tampered) return block(task, tampered);
  task.data.headSha = await git("rev-parse", "HEAD");
  return task.data.headSha;
}

async function runTests({ config, dir, task, git }) {
  const failure = await testFailure({ config, dir });
  // Analyse exactly what was committed, not files the tests rewrote.
  await git("reset", "--quiet", "--hard", "HEAD");
  return failure ? block(task, `tests failed: ${failure}`) : "passed";
}

async function analyze({ config, dir, branch, task }) {
  task.data.ceTaskId = await analyzeBranch({ config, dir, branch });
  task.data.analyzedSha = task.data.headSha;
  return task.data.ceTaskId;
}

async function qualityGate(context) {
  const { task } = context;
  const gate = await checkQualityGate(context, task.data.ceTaskId);
  task.data.gate = gate.status;
  if (gate.status !== "OK") block(task, `Quality Gate ${gate.status}: ${gate.failed.join(", ") || "no detail"}`);
  return gate;
}

async function pushBranch({ config, branch, task, git }) {
  const head = await git("rev-parse", "HEAD");
  if (head !== task.data.analyzedSha) throw new Error("the branch changed after it was analysed");
  const ref = `refs/heads/${branch}`;
  const [remoteSha = ""] = (await git("ls-remote", config.remoteUrl, ref)).split("\t");
  await git("push", "--quiet", `--force-with-lease=${ref}:${remoteSha}`, config.remoteUrl, `${head}:${ref}`);
  return head;
}

function pullBody(task) {
  const link = task.number ? `\n\nCloses #${task.number}` : "";
  return [
    `Automated nightshift fix for \`${task.id}\`.`,
    "",
    `- Tests: passed`,
    `- SonarQube Quality Gate: ${task.data.gate}`,
    `- Analysed commit: ${task.data.analyzedSha}${link}`,
  ].join("\n");
}

async function openPull({ config, branch, task, fetch }) {
  if (task.data.gate !== "OK") throw new Error("refusing to open a pull request without a passing Quality Gate");
  const github = githubClient(config.github, fetch);
  const existing = await github.findOpenPull(branch);
  const pull =
    existing ??
    (await github.createPull({
      head: branch,
      base: config.baseBranch,
      title: `nightshift: ${task.title}`.slice(0, 200),
      body: pullBody(task),
    }));
  task.prUrl = pull.html_url;
  return task.prUrl;
}

const STEPS = [
  ["prepare_workspace", prepareWorkspace],
  ["apply_fix", applyFix],
  ["commit_changes", commitChanges],
  ["run_tests", runTests],
  ["sonar_analysis", analyze],
  ["quality_gate", qualityGate],
  ["push_branch", pushBranch],
  ["open_pr", openPull],
];

function buildSteps(context) {
  return STEPS.map(([name, action]) => ({
    name,
    run: async () => {
      const { task, state } = context;
      if (task.outcome) return "skipped";
      const git = existsSync(context.dir) ? gitIn(context.config, context.dir) : undefined;
      const summary = await action({ ...context, git });
      // Saved here, before Omega checkpoints the step as done.
      state.save();
      return summary;
    },
  }));
}

async function finish({ state, task, dir, memory }) {
  const status = task.outcome?.status ?? "done";
  const reason = task.outcome?.reason ?? null;
  state.update(task.id, { status, reason, checkpoint: null });
  await memory.remember(task.id, `${status}: ${reason ?? task.prUrl}`);
  // A blocked task keeps its work directory so a person can look at it.
  if (status !== "blocked") rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}

async function recordFailure({ config, state, task, memory, log }, error) {
  const failures = task.failures + 1;
  const status = failures >= config.maxAttempts ? "failed" : "in_progress";
  const reason = log.mask(error.message);
  state.update(task.id, { failures, status, reason });
  await memory.remember(task.id, `attempt ${failures} failed: ${reason}`);
}

/** Take one task from queued (or half done) to a pull request, a block or a recorded failure. */
export async function fixTask({ config, state, log, fetch, memory }, id) {
  const task = state.update(id, { status: "in_progress" });
  const dir = path.join(config.runsDir, "work", slug(id));
  if (task.checkpoint && !existsSync(path.join(dir, ".git"))) {
    state.update(id, { checkpoint: null, data: {}, outcome: null });
  }
  const context = { config, state, log, fetch, memory, task, dir, branch: branchFor(id) };
  mkdirSync(path.dirname(dir), { recursive: true });
  try {
    await runSteps({
      agent: fixer,
      label: `fixer[${id}]`,
      steps: buildSteps(context),
      log,
      checkpoint: task.checkpoint,
      saveCheckpoint: (checkpoint) => {
        state.data.lastStep = { agent: "fixer", task: id, step: checkpoint.completedNodeIds.at(-1) };
        state.update(id, { checkpoint });
      },
    });
    await finish(context);
  } catch (error) {
    await recordFailure(context, error);
  }
  return state.task(id);
}
