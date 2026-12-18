#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import { loadConfig, loadEnvFile } from "./config.js";
import { StateStore, acquireLock } from "./lib/state.js";
import { runNightshift } from "./nightshift.js";
import { writeReport } from "./report.js";

const USAGE = "usage: node src/cli.js [all | scout | fix | report | approve <task id>]";

function approve(config, id) {
  const release = acquireLock(config.runsDir);
  try {
    new StateStore(config.runsDir).approve(id);
    console.log(`queued ${id}`);
  } finally {
    release();
  }
}

function packageVersion() {
  const file = new URL("../package.json", import.meta.url);
  return JSON.parse(readFileSync(file, "utf8")).version;
}

async function main([command = "all", argument]) {
  if (command === "--version" || command === "-v") {
    console.log(packageVersion());
    return;
  }
  loadEnvFile();
  const config = loadConfig();
  if (command === "report") {
    console.log(writeReport(config.runsDir, { state: new StateStore(config.runsDir) }));
  } else if (command === "approve" && argument) {
    approve(config, argument);
  } else if (["all", "scout", "fix"].includes(command)) {
    const { state } = await runNightshift(config, { command, echo: (line) => console.log(line) });
    console.log(`report: ${path.join(config.runsDir, "morning-report.md")}`);
    if (state.tasks().some((task) => ["failed", "in_progress"].includes(task.status))) process.exitCode = 2;
  } else {
    console.error(USAGE);
    process.exitCode = 64;
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
