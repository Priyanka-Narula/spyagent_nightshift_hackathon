// Runs a nightshift that stops at the Quality Gate, so a test can SIGKILL it there.
import { writeFileSync } from "node:fs";
import { loadConfig } from "../../src/config.js";
import { runNightshift } from "../../src/nightshift.js";
import { fakeFetch } from "./fixture.js";

// If the test that started this process dies without killing it, do not linger.
setTimeout(() => process.exit(2), 200_000);

const fetch = fakeFetch({
  intercept: (url) => {
    if (url.pathname !== "/api/ce/task") return undefined;
    writeFileSync(process.env.MARKER_FILE, "at the gate");
    return new Promise(() => setInterval(() => {}, 1000));
  },
});

await runNightshift(loadConfig(process.env), { fetch });
