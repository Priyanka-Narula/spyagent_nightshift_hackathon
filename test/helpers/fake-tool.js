// Stands in for Tirion, the SonarQube scanner and npm. Each call is recorded in CALLS_FILE.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [tool, ...args] = process.argv.slice(2);
appendFileSync(process.env.CALLS_FILE, `${JSON.stringify({ tool, args })}\n`);

function tirion() {
  const dir = args[args.indexOf("--cd") + 1];
  if (process.env.GITHUB_TOKEN || process.env.SONAR_TOKEN) process.exit(3);
  const extra = process.env.FAKE_TIRION;
  if (extra === "nothing") return;
  const body = extra === "suppress" ? `export const x = 1; // NO${"SONAR"}\n` : "export const x = 1;\n";
  writeFileSync(path.join(dir, "fix.js"), body);
  if (extra === "break") writeFileSync(path.join(dir, "broken"), "yes");
}

function scanner() {
  if (!process.env.SONAR_TOKEN) process.exit(3);
  mkdirSync(".scannerwork", { recursive: true });
  writeFileSync(path.join(".scannerwork", "report-task.txt"), "ceTaskId=ce-1\n");
}

function npm() {
  if (args[0] === "outdated") {
    console.log(JSON.stringify({ widget: { current: "1.0.0", wanted: "1.0.0", latest: "2.0.0" } }));
    process.exit(1);
  }
  mkdirSync("node_modules", { recursive: true });
  const spec = args.find((arg) => arg.startsWith("widget@"));
  if (!spec) return;
  const manifest = JSON.parse(readFileSync("package.json", "utf8"));
  manifest.dependencies.widget = spec.slice("widget@".length);
  writeFileSync("package.json", JSON.stringify(manifest, null, 2));
}

({ tirion, scanner, npm })[tool]();
