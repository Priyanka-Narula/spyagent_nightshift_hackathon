import path from "node:path";
import { writeAtomic } from "./lib/state.js";

const SECTIONS = [
  ["done", "Pull requests opened"],
  ["blocked", "Blocked (needs a person)"],
  ["failed", "Failed after all attempts"],
  ["in_progress", "Interrupted, resumes on the next run"],
  ["needs_approval", "Waiting for approval"],
  ["queued", "Still queued"],
  ["no_change", "No change needed"],
];

const oneLine = (text) => String(text).replaceAll(/\s+/g, " ").slice(0, 300);

function taskLine(task) {
  const link = task.prUrl ? ` ${task.prUrl}` : "";
  const reason = task.reason ? ` (${oneLine(task.reason)})` : "";
  return `- \`${task.id}\` ${oneLine(task.title)}${link}${reason}`;
}

export function renderReport({ state, notes = [], logFile }) {
  const tasks = state.tasks();
  const lines = ["# Nightshift morning report", "", `Generated ${new Date().toISOString()}`];
  if (logFile) lines.push(`Log: \`${path.basename(logFile)}\``);
  if (notes.length > 0) lines.push("", "## Attention", "", ...notes.map((note) => `- ${oneLine(note)}`));
  lines.push("", "## Scout", "");
  const results = Object.entries(state.data.scout.results);
  if (results.length === 0) lines.push("- no scan recorded");
  for (const [source, result] of results) {
    const note = result.note ? `: ${oneLine(result.note)}` : `, ${result.tasks.length} found`;
    lines.push(`- ${source}: ${result.status}${note}`);
  }
  for (const [status, heading] of SECTIONS) {
    const matching = tasks.filter((task) => task.status === status);
    if (matching.length > 0) lines.push("", `## ${heading} (${matching.length})`, "", ...matching.map(taskLine));
  }
  if (tasks.some((task) => ["needs_approval", "blocked", "failed"].includes(task.status))) {
    lines.push("", "To queue one of these again: `npm run nightshift -- approve <task id>`");
  }
  return `${lines.join("\n")}\n`;
}

export function writeReport(runsDir, context) {
  const file = path.join(runsDir, "morning-report.md");
  writeAtomic(file, renderReport(context));
  return file;
}
