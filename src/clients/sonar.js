import { setTimeout as sleep } from "node:timers/promises";
import { requestJson } from "./http.js";

const MAX_PAGES = 10;

export function sonarClient({ host, token, organization, projectKey, pollMs }, fetchImpl) {
  const call = (route, params) =>
    requestJson(fetchImpl, `${host}/api${route}?${new URLSearchParams(params)}`, { token });

  return {
    async openIssues() {
      const issues = [];
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const body = await call("/issues/search", {
          componentKeys: projectKey,
          organization,
          resolved: "false",
          ps: "100",
          p: String(page),
        });
        issues.push(...body.issues);
        if (body.issues.length < 100) break;
      }
      return issues;
    },

    /** Wait for the server to process one uploaded report and return its analysis id. */
    async waitForAnalysis(taskId, timeoutMs) {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const { task } = await call("/ce/task", { id: taskId });
        if (task.status === "SUCCESS") return task.analysisId;
        if (task.status === "FAILED" || task.status === "CANCELED") {
          throw new Error(`SonarQube analysis ${task.status}: ${task.errorMessage ?? "no detail"}`);
        }
        if (Date.now() > deadline) throw new Error(`SonarQube analysis still ${task.status} after timeout`);
        await sleep(pollMs);
      }
    },

    async qualityGate(analysisId) {
      const { projectStatus } = await call("/qualitygates/project_status", { analysisId });
      return projectStatus;
    },
  };
}
