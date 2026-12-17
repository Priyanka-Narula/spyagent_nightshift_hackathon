import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const DEFAULT_SCANNER = path.join(ROOT_DIR, "node_modules", "@sonar", "scan", "bin", "sonar-scanner.js");

export function loadEnvFile(file = path.join(ROOT_DIR, ".env")) {
  if (existsSync(file)) process.loadEnvFile(file);
}

const list = (value) =>
  (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

const positive = (value, fallback) => {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : fallback;
};

export function loadConfig(env = process.env) {
  const githubRepo = env.GITHUB_REPOSITORY ?? "";
  return {
    env,
    repoDir: path.resolve(ROOT_DIR, env.REPO_DIR || "."),
    runsDir: path.resolve(ROOT_DIR, env.RUNS_DIR || "runs"),
    github: {
      api: env.GITHUB_API_URL || "https://api.github.com",
      repo: githubRepo,
      token: env.GITHUB_TOKEN ?? "",
      trustLabel: env.TRUST_LABEL || "nightshift",
    },
    remoteUrl: env.TARGET_REMOTE_URL || (githubRepo && `https://github.com/${githubRepo}.git`),
    baseBranch: env.BASE_BRANCH || "main",
    sonar: {
      host: env.SONAR_HOST_URL || "https://sonarcloud.io",
      token: env.SONAR_TOKEN ?? "",
      organization: env.SONAR_ORGANIZATION ?? "",
      projectKey: env.SONAR_PROJECT_KEY ?? "",
      scannerCommand: env.SONAR_SCANNER_COMMAND || `${process.execPath} ${DEFAULT_SCANNER}`,
      pollMs: positive(env.SONAR_POLL_MS, 5000),
    },
    tirion: {
      command: env.TIRION_COMMAND || "tirion",
      access: env.TIRION_ACCESS || "workspace",
      permissionMode: env.TIRION_PERMISSION_MODE || "fail-on-ask",
    },
    npmCommand: env.NPM_COMMAND || "npm",
    testCommand: env.TEST_COMMAND || "npm test",
    coverageCommand: env.COVERAGE_COMMAND || "npm run coverage --if-present",
    ignoreDependencies: list(env.DEPENDENCY_IGNORE),
    maxTasks: positive(env.MAX_TASKS_PER_RUN, 5),
    maxAttempts: positive(env.MAX_ATTEMPTS, 3),
    stepTimeoutMs: positive(env.STEP_TIMEOUT_MS, 1_800_000),
  };
}

/** Settings the Fixer cannot work without. It never guesses past a missing Quality Gate. */
export function missingForFix(config) {
  const required = {
    GITHUB_REPOSITORY: config.github.repo,
    GITHUB_TOKEN: config.github.token,
    SONAR_TOKEN: config.sonar.token,
    SONAR_ORGANIZATION: config.sonar.organization,
    SONAR_PROJECT_KEY: config.sonar.projectKey,
  };
  return Object.keys(required).filter((name) => !required[name]);
}
