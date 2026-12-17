import { fixTask } from "./agents/fixer.js";
import { runScout } from "./agents/scout.js";
import { missingForFix } from "./config.js";
import { createLogger } from "./lib/log.js";
import { StateStore, acquireLock } from "./lib/state.js";
import { taskMemory } from "./memory.js";
import { writeReport } from "./report.js";

/** Half-done tasks first, then the queue, each at most once per run. */
function pickTasks(state, limit) {
  const byStatus = (status) => state.tasks().filter((task) => task.status === status);
  return [...byStatus("in_progress"), ...byStatus("queued")].slice(0, limit).map((task) => task.id);
}

async function runFixer(context, notes) {
  const { config, state, log } = context;
  const missing = missingForFix(config);
  if (missing.length > 0) {
    notes.push(`Fixer did not run, so no pull request can be opened: set ${missing.join(", ")}`);
    log("fixer", "not configured", { missing });
    return;
  }
  const memory = taskMemory(config.runsDir);
  for (const id of pickTasks(state, config.maxTasks)) {
    await fixTask({ ...context, memory }, id);
  }
}

export async function runNightshift(config, { command = "all", fetch = globalThis.fetch, echo } = {}) {
  const release = acquireLock(config.runsDir);
  const notes = [];
  let state;
  let log;
  try {
    const secrets = [config.github.token, config.sonar.token];
    log = createLogger(config.runsDir, { secrets, echo });
    state = new StateStore(config.runsDir);
    log("nightshift", "started", { command, resumingFrom: state.data.lastStep });
    const context = { config, state, log, fetch };
    if (command === "all" || command === "scout") await runScout(context);
    if (command === "all" || command === "fix") await runFixer(context, notes);
    log("nightshift", "finished");
  } catch (error) {
    notes.push(`The run stopped early: ${error.message}`);
    log?.("nightshift", "crashed", { error: error.message });
    throw error;
  } finally {
    try {
      if (state) writeReport(config.runsDir, { state, notes, logFile: log.file });
    } finally {
      release();
    }
  }
  return { state, notes };
}
