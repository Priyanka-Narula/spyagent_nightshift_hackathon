import { readFileSync } from "node:fs";
import path from "node:path";
import { childEnv, isAnySecret, isForgeSecret, runNpm, runOk, splitCommand } from "../lib/exec.js";
import { writeAtomic } from "../lib/state.js";
import { fixer } from "../omega/team.js";

const SECTIONS = ["dependencies", "devDependencies", "optionalDependencies"];

function rangeFlags(range) {
  if (/^\d/.test(range)) return ["--save-exact"];
  return range.startsWith("~") ? ["--save-prefix=~"] : [];
}

/** Dependency tasks are a mechanical patch, so no model is involved. */
export async function updateDependency({ config, task, dir }) {
  const manifest = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
  const section = SECTIONS.find((name) => manifest[name]?.[task.package]);
  if (!section) return `${task.package} is not declared in package.json on ${config.baseBranch}`;
  const flags = rangeFlags(manifest[section][task.package]);
  const args = ["install", `${task.package}@${task.version}`, ...flags, "--no-audit", "--no-fund"];
  const options = { cwd: dir, env: childEnv(config.env, { strip: isAnySecret }), timeoutMs: config.stepTimeoutMs };
  await runNpm(config.npmCommand, args, options, runOk);
  return undefined;
}

export function buildPrompt(task, notes) {
  const history = notes.length > 0 ? `\n## Earlier attempts\n${notes.join("\n")}\n` : "";
  return `${fixer.instructions}\n\n## Task ${task.id}\n${task.title}\n\n${task.detail ?? ""}\n${history}`;
}

/** Hand the code change to a headless Tirion run inside the task's work directory. */
export async function askTirion({ config, task, dir, notes, promptFile }) {
  writeAtomic(promptFile, buildPrompt(task, notes));
  const [command, ...prefix] = splitCommand(config.tirion.command);
  await runOk(
    command,
    [
      ...prefix,
      "--cd",
      dir,
      "--access",
      config.tirion.access,
      "--prompt-permission-mode",
      config.tirion.permissionMode,
      "--prompt",
      `@${promptFile}`,
    ],
    { cwd: dir, env: childEnv(config.env, { strip: isForgeSecret }), timeoutMs: config.stepTimeoutMs },
  );
}
