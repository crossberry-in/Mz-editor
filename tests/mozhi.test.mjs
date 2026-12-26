import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const MZ_FILES = [
  "src/mozhi/editor.mz",
  "src/mozhi/tokenizer.mz",
  "src/mozhi/indentation.mz",
  "src/mozhi/search.mz",
  "src/mozhi/brackets.mz",
  "src/mozhi/utils.mz",
  "packages/mz-editor-core/package.mz",
];

test("Mozhi core sources exist and export pub functions", () => {
  for (const rel of MZ_FILES) {
    const url = new URL("../" + rel, import.meta.url);
    assert.ok(existsSync(url), rel + " missing");
    const src = readFileSync(url, "utf8");
    assert.ok(src.includes("pub fn"), rel + " should define public functions");
  }
  const core = readFileSync(new URL("../packages/mz-editor-core/package.mz", import.meta.url), "utf8");
  assert.ok(core.includes("mz-editor-core") || core.includes("src/mozhi"));
  assert.ok(existsSync(new URL("../mozhi.toml", import.meta.url)));
  assert.ok(existsSync(new URL("../mz.toml", import.meta.url)));
});

test("Mozhi core smoke test runs when a real mz interpreter is installed", (t) => {
  const probe = spawnSync("mz", ["--version"], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) {
    t.skip("mz/mozhi interpreter not installed in this environment — " +
      "core_test.mz not executed (install: https://github.com/crossberry-in/mz-docs). " +
      "No verification is claimed without the compiler.");
    return;
  }
  const run = spawnSync("mz", ["tests/mozhi/core_test.mz"], {
    cwd: new URL("..", import.meta.url).pathname,
    encoding: "utf8",
    timeout: 30000,
  });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  assert.ok(run.stdout.includes("ALL PASS"), run.stdout);
});
