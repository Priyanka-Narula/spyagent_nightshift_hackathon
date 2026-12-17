import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import path from "node:path";

const MAX_CAPTURE = 200_000;

/** Resolve a program to an absolute path so nothing is looked up through a relative PATH entry. */
export function resolveExecutable(name, env) {
  if (path.isAbsolute(name)) return name;
  for (const dir of (env.PATH ?? "").split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const candidate = path.join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not in this directory; try the next one.
    }
  }
  throw new Error(`executable not found on PATH: ${name}`);
}

export const splitCommand = (command) => command.trim().split(/\s+/);

/** Run a configured npm command line such as "npm" followed by `args`. */
export function runNpm(commandLine, args, options, runner = run) {
  const [command, ...prefix] = splitCommand(commandLine);
  return runner(command, [...prefix, ...args], options);
}

/** A child environment that uses this process's Node and leaves out the variables named by `strip`. */
export function childEnv(env, { strip = () => false, extra = {} } = {}) {
  const kept = Object.fromEntries(Object.entries(env).filter(([key]) => !strip(key)));
  kept.PATH = [path.dirname(process.execPath), env.PATH].filter(Boolean).join(path.delimiter);
  return { ...kept, ...extra };
}

export const isForgeSecret = (key) => ["GITHUB_TOKEN", "GH_TOKEN", "SONAR_TOKEN"].includes(key);

export const isAnySecret = (key) => /(TOKEN|SECRET|SECRET_KEY|API_KEY|PASSWORD)$/.test(key);

/** Run a program without a shell. Resolves with the exit code; rejects only if it cannot start. */
export function run(command, args, { cwd, env = process.env, timeoutMs = 600_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(resolveExecutable(command, env), args, {
      cwd,
      env,
      timeout: timeoutMs,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout = (stdout + chunk).slice(-MAX_CAPTURE);
    });
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + chunk).slice(-MAX_CAPTURE);
    });
    child.on("error", reject);
    child.on("close", (code, signal) => resolve({ code: code ?? 1, signal, stdout, stderr }));
  });
}

export const tail = (result, length = 800) => `${result.stdout}\n${result.stderr}`.trim().slice(-length);

export async function runOk(command, args, options) {
  const result = await run(command, args, options);
  if (result.code !== 0) {
    throw new Error(`${path.basename(command)} ${args[0] ?? ""} exited ${result.code}: ${tail(result)}`);
  }
  return result;
}
