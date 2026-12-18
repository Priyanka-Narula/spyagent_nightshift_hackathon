import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "cli.js");

for (const flag of ["--help", "-h"]) {
  test(`cli ${flag} prints usage and exits 0`, () => {
    const result = spawnSync(process.execPath, [CLI, flag], { encoding: "utf8" });
    assert.equal(result.status, 0);
    assert.match(result.stdout, /usage: node src\/cli\.js/);
    for (const command of ["all", "scout", "fix", "report"]) {
      assert.match(result.stdout, new RegExp(`^  ${command}\\s`, "m"));
    }
  });
}
