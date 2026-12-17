// Runs the tests with coverage and writes coverage/lcov.info for SonarQube.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";

mkdirSync("coverage", { recursive: true });
const result = spawnSync(
  process.execPath,
  [
    "--test",
    "--test-force-exit",
    "--experimental-test-coverage",
    "--test-coverage-include=src/**",
    "--test-coverage-lines=80",
    "--test-reporter=spec",
    "--test-reporter-destination=stdout",
    "--test-reporter=lcov",
    "--test-reporter-destination=coverage/lcov.info",
    "test/**/*.test.js",
  ],
  { stdio: "inherit", timeout: 900_000 },
);
process.exitCode = result.status ?? 1;
