import { requestJson } from "./http.js";

const MAX_PAGES = 10;

export function githubClient({ api, repo, token }, fetchImpl) {
  const call = (route, options) => requestJson(fetchImpl, `${api}/repos/${repo}${route}`, { token, ...options });
  return {
    /** Open issues, without the pull requests GitHub returns from the same route. */
    async openIssues() {
      const issues = [];
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const batch = await call(`/issues?state=open&per_page=100&page=${page}`);
        issues.push(...batch.filter((item) => !item.pull_request));
        if (batch.length < 100) break;
      }
      return issues;
    },

    async findOpenPull(branch) {
      const head = encodeURIComponent(`${repo.split("/")[0]}:${branch}`);
      const [pull] = await call(`/pulls?state=open&head=${head}`);
      return pull;
    },

    createPull({ head, base, title, body }) {
      return call("/pulls", { method: "POST", body: { head, base, title, body } });
    },
  };
}
