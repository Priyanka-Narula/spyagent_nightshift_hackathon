import { scout } from "../omega/team.js";
import { runSteps } from "../omega/workflow.js";
import { githubIssues, outdatedDependencies, sonarIssues } from "./sources.js";

const SOURCES = [
  { name: "dependency", step: "scan_dependencies", scan: outdatedDependencies, needs: () => [] },
  {
    name: "github",
    step: "scan_github",
    scan: githubIssues,
    needs: (config) => (config.github.repo ? [] : ["GITHUB_REPOSITORY"]),
  },
  {
    name: "sonar",
    step: "scan_sonar",
    scan: sonarIssues,
    needs: (config) => [
      ...(config.sonar.projectKey ? [] : ["SONAR_PROJECT_KEY"]),
      ...(config.sonar.organization ? [] : ["SONAR_ORGANIZATION"]),
    ],
  },
];

/** One source failing or missing its settings never stops the other two. */
async function scanSource(source, context) {
  const missing = source.needs(context.config);
  if (missing.length > 0) return { status: "skipped", note: `set ${missing.join(", ")}`, tasks: [] };
  try {
    return { status: "ok", tasks: await source.scan(context) };
  } catch (error) {
    return { status: "error", note: context.log.mask(error.message), tasks: [] };
  }
}

function mergeTask(state, found) {
  const known = state.data.tasks[found.id];
  const waiting = found.needsApproval && !known?.approved;
  if (!known) {
    const now = new Date().toISOString();
    state.data.tasks[found.id] = {
      ...found,
      status: waiting ? "needs_approval" : "queued",
      failures: 0,
      checkpoint: null,
      data: {},
      createdAt: now,
      updatedAt: now,
    };
    return 1;
  }
  if (["queued", "needs_approval", "obsolete"].includes(known.status)) {
    Object.assign(known, found, { status: waiting ? "needs_approval" : "queued" });
  }
  return 0;
}

/** Drop queued work that a successful scan no longer reports: it was fixed or closed elsewhere. */
function retire(state, source, tasks) {
  const present = new Set(tasks.map((task) => task.id));
  for (const task of state.tasks()) {
    const waiting = ["queued", "needs_approval"].includes(task.status);
    if (task.source === source && waiting && !present.has(task.id)) task.status = "obsolete";
  }
}

function queueTasks(state) {
  let added = 0;
  for (const [source, result] of Object.entries(state.data.scout.results)) {
    if (result.status !== "ok") continue;
    for (const found of result.tasks) added += mergeTask(state, found);
    retire(state, source, result.tasks);
  }
  state.save();
  return { added };
}

export async function runScout({ config, state, log, fetch }) {
  const { scout: saved } = state.data;
  if (!saved.checkpoint) saved.results = {};
  const steps = SOURCES.map((source) => ({
    name: source.step,
    run: async () => {
      const result = await scanSource(source, { config, log, fetch });
      state.data.scout.results[source.name] = result;
      state.save();
      return { status: result.status, note: result.note, found: result.tasks.length };
    },
  }));
  steps.push({ name: "queue_tasks", run: () => queueTasks(state) });
  await runSteps({
    agent: scout,
    steps,
    log,
    checkpoint: saved.checkpoint,
    saveCheckpoint: (checkpoint) => {
      state.data.scout.checkpoint = checkpoint;
      state.data.lastStep = { agent: "scout", step: checkpoint.completedNodeIds.at(-1), at: checkpoint.createdAt };
      state.save();
    },
  });
  state.data.scout.checkpoint = null;
  state.save();
}
