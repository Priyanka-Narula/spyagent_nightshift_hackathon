import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";

/** Append-only, timestamped JSON lines in runs/. Secret values are masked before anything is written. */
export function createLogger(runsDir, { secrets = [], echo = () => {} } = {}) {
  mkdirSync(runsDir, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(":", "-");
  const file = path.join(runsDir, `${stamp}-${process.pid}.log`);
  const mask = (text) => secrets.filter(Boolean).reduce((out, secret) => out.replaceAll(secret, "***"), text);
  const log = (step, message, details) => {
    const line = mask(JSON.stringify({ time: new Date().toISOString(), step, message, ...details }));
    appendFileSync(file, `${line}\n`);
    echo(line);
  };
  log.file = file;
  log.mask = mask;
  return log;
}
