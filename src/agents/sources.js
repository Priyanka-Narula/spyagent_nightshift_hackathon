import { githubClient } from "../clients/github.js";
import { sonarClient } from "../clients/sonar.js";
import { childEnv, isAnySecret, runNpm, tail } from "../lib/exec.js";

const TRUSTED = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

export async function outdatedDependencies({ config }) {
  const result = await runNpm(config.npmCommand, ["outdated", "--json"], {
    cwd: config.repoDir,
    env: childEnv(config.env, { strip: isAnySecret }),
  });
  // npm exits 1 when something is outdated, so the JSON decides what happened.
  const report = result.stdout.trim() ? JSON.parse(result.stdout) : {};
  if (report.error || (result.code !== 0 && !result.stdout.trim())) {
    throw new Error(`npm outdated failed: ${tail(result, 300)}`);
  }
  return Object.entries(report).flatMap(([name, entry]) => {
    const info = Array.isArray(entry) ? entry[0] : entry;
    const current = info.current ?? info.wanted;
    if (!info.latest || current === info.latest || config.ignoreDependencies.includes(name)) return [];
    return [
      {
        id: `dependency:${name}@${info.latest}`,
        source: "dependency",
        title: `Update ${name} from ${current} to ${info.latest}`,
        package: name,
        version: info.latest,
      },
    ];
  });
}

export async function githubIssues({ config, fetch }) {
  const issues = await githubClient(config.github, fetch).openIssues();
  return issues.map((issue) => {
    const labelled = issue.labels.some((label) => label.name === config.github.trustLabel);
    return {
      id: `github:${issue.number}`,
      source: "github",
      title: issue.title,
      detail: (issue.body ?? "").slice(0, 4000),
      url: issue.html_url,
      number: issue.number,
      // Anyone can open an issue on a public repository; only trusted ones reach Tirion unattended.
      needsApproval: !labelled && !TRUSTED.has(issue.author_association),
    };
  });
}

export async function sonarIssues({ config, fetch }) {
  const issues = await sonarClient(config.sonar, fetch).openIssues();
  return issues.map((issue) => {
    const file = issue.component.slice(issue.component.indexOf(":") + 1);
    const line = issue.line ? ` at line ${issue.line}` : "";
    return {
      id: `sonar:${issue.key}`,
      source: "sonar",
      title: issue.message,
      detail: `Rule ${issue.rule} in ${file}${line}.`,
    };
  });
}
