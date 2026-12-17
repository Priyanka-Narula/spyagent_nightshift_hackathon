import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

/** Write through a temp file and rename, so a kill mid-write leaves the previous file intact. */
export function writeAtomic(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

function readIfPresent(file) {
  try {
    return readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}

const emptyState = () => ({ version: 1, tasks: {}, scout: { checkpoint: null, results: {} }, lastStep: null });

export class StateStore {
  constructor(runsDir) {
    this.file = path.join(runsDir, "state.json");
    const text = readIfPresent(this.file);
    // A corrupt state file throws here on purpose: starting over could open duplicate pull requests.
    this.data = text === undefined ? emptyState() : JSON.parse(text);
  }

  save() {
    writeAtomic(this.file, `${JSON.stringify(this.data, null, 2)}\n`);
  }

  tasks() {
    return Object.values(this.data.tasks);
  }

  task(id) {
    return this.data.tasks[id];
  }

  update(id, changes) {
    const task = this.data.tasks[id];
    Object.assign(task, changes, { updatedAt: new Date().toISOString() });
    this.save();
    return task;
  }

  /** Put a task that stopped (blocked, failed or waiting for approval) back in the queue from the start. */
  approve(id) {
    if (!this.task(id)) throw new Error(`unknown task: ${id}`);
    return this.update(id, {
      status: "queued",
      approved: true,
      failures: 0,
      checkpoint: null,
      outcome: null,
      data: {},
      reason: null,
    });
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** One nightshift at a time per runs directory. A lock left by a dead process is taken over. */
export function acquireLock(runsDir) {
  const file = path.join(runsDir, "nightshift.lock");
  mkdirSync(runsDir, { recursive: true });
  const owner = Number(readIfPresent(file));
  if (owner && owner !== process.pid && isAlive(owner)) {
    throw new Error(`another nightshift is running (pid ${owner}); remove ${file} if that is wrong`);
  }
  if (owner) unlinkSync(file);
  writeFileSync(file, String(process.pid), { flag: "wx" });
  return () => unlinkSync(file);
}
