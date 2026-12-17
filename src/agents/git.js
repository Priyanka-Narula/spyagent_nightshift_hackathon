import { childEnv, isForgeSecret, runOk } from "../lib/exec.js";

// The work directory holds code and settings a fix may have written, so hooks and monitors stay off.
const SAFE = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];

function authEnv(config) {
  const extra = { GIT_TERMINAL_PROMPT: "0" };
  if (config.github.token && config.remoteUrl.startsWith("https://github.com/")) {
    const basic = Buffer.from(`x-access-token:${config.github.token}`).toString("base64");
    // Passed through the environment so the token is not visible in the process list or saved to disk.
    Object.assign(extra, {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
      GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
    });
  }
  return childEnv(config.env, { strip: isForgeSecret, extra });
}

export function gitIn(config, cwd) {
  const env = authEnv(config);
  return async (...args) => (await runOk("git", [...SAFE, ...args], { cwd, env })).stdout.trim();
}
