import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { sonarClient } from "../clients/sonar.js";
import { childEnv, isAnySecret, run, runNpm, runOk, splitCommand, tail } from "../lib/exec.js";

const SONAR_CONFIG = new Set(["sonar-project.properties", ".sonarcloud.properties"]);
// Split so this file does not itself contain the marker SonarQube reads as "skip this line".
const SUPPRESSION = new RegExp(`^\\+.*NO${"SONAR"}`, "m");

/** A fix must not pass the gate by changing what the gate looks at. */
export async function tamperingReason(git, baseSha) {
  const files = (await git("diff", "--name-only", baseSha, "HEAD")).split("\n");
  if (files.some((file) => SONAR_CONFIG.has(path.basename(file)))) return "the fix edits SonarQube configuration";
  const patch = await git("diff", "--unified=0", baseSha, "HEAD");
  return SUPPRESSION.test(patch) ? "the fix adds an analysis suppression comment" : undefined;
}

function installArgs(dir) {
  return existsSync(path.join(dir, "package-lock.json")) ? ["ci"] : ["install", "--no-package-lock"];
}

/** Returns why the tests failed, or undefined when tests and coverage both passed. */
export async function testFailure({ config, dir }) {
  const options = { cwd: dir, env: childEnv(config.env, { strip: isAnySecret }), timeoutMs: config.stepTimeoutMs };
  if (existsSync(path.join(dir, "package.json")) && !existsSync(path.join(dir, "node_modules"))) {
    await runNpm(config.npmCommand, [...installArgs(dir), "--no-audit", "--no-fund"], options, runOk);
  }
  for (const line of [config.testCommand, config.coverageCommand]) {
    const [command, ...args] = splitCommand(line);
    const result = await run(command, args, options);
    if (result.code !== 0) return `\`${line}\` exited ${result.code}: ${tail(result, 600)}`;
  }
  return undefined;
}

/** Upload a branch analysis and return the id of the server task that processes it. */
export async function analyzeBranch({ config, dir, branch }) {
  const report = path.join(dir, ".scannerwork", "report-task.txt");
  rmSync(report, { force: true });
  const { host, organization, projectKey, token, scannerCommand } = config.sonar;
  const [command, ...prefix] = splitCommand(scannerCommand);
  await runOk(
    command,
    [
      ...prefix,
      `-Dsonar.host.url=${host}`,
      `-Dsonar.organization=${organization}`,
      `-Dsonar.projectKey=${projectKey}`,
      `-Dsonar.branch.name=${branch}`,
    ],
    {
      cwd: dir,
      env: childEnv(config.env, { strip: isAnySecret, extra: { SONAR_TOKEN: token } }),
      timeoutMs: config.stepTimeoutMs,
    },
  );
  const taskId = readFileSync(report, "utf8")
    .split("\n")
    .find((line) => line.startsWith("ceTaskId="))
    ?.slice("ceTaskId=".length)
    .trim();
  if (!taskId) throw new Error("the scanner wrote no ceTaskId, so the Quality Gate cannot be checked");
  return taskId;
}

/** Only an explicit OK passes. ERROR, NONE and anything unknown do not. */
export async function checkQualityGate({ config, fetch }, taskId) {
  const sonar = sonarClient(config.sonar, fetch);
  const analysisId = await sonar.waitForAnalysis(taskId, config.stepTimeoutMs);
  const gate = await sonar.qualityGate(analysisId);
  const failed = (gate.conditions ?? [])
    .filter((condition) => condition.status === "ERROR")
    .map((condition) => `${condition.metricKey}=${condition.actualValue}`);
  return { status: gate.status, failed };
}
