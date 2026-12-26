import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, readFileSync, statSync } from "node:fs";

const require = createRequire(import.meta.url);
const CodeEditor = require("../dist/editor.js");

test("public API shape", () => {
  assert.equal(typeof CodeEditor.create, "function");
  assert.equal(typeof CodeEditor.registerLanguage, "function");
  assert.equal(CodeEditor.version, "1.0.0");
  assert.deepEqual(CodeEditor.languages(), ["html", "css", "javascript", "mozhi", "json"]);
});

test("create() fails clearly without a DOM or element", () => {
  assert.throws(() => CodeEditor.create({}), /element|DOM/);
  assert.throws(() => CodeEditor.create(), /element|DOM/);
});

test("registerLanguage validates input and custom tokenizers render", () => {
  assert.throws(() => CodeEditor.registerLanguage("", { tokenizer: () => [] }), TypeError);
  assert.throws(() => CodeEditor.registerLanguage("x", {}), TypeError);
  CodeEditor.registerLanguage("todo-lang", {
    tokenizer: (text) => [{ type: "keyword", text: "TODO" }, { type: "plain", text: text.slice(4) }],
  });
  assert.ok(CodeEditor.languages().includes("todo-lang"));
  const toks = CodeEditor._internals.tokenize("TODO fix this", "todo-lang");
  assert.equal(toks[0].type, "keyword");
  const html = CodeEditor._internals.renderHighlighted("TODO fix", "todo-lang", {
    customTokenizer: (text) => [{ type: "keyword", text: "TODO" }, { type: "plain", text: text.slice(4) }],
  });
  assert.ok(html.includes("tok-keyword"));
});

test("dist files exist, minified JS is smaller, themes are included", () => {
  for (const f of ["dist/editor.js", "dist/editor.min.js", "dist/editor.css", "dist/editor.min.css"]) {
    assert.ok(existsSync(new URL("../" + f, import.meta.url)), f + " missing — run npm run build");
  }
  const full = statSync(new URL("../dist/editor.js", import.meta.url)).size;
  const min = statSync(new URL("../dist/editor.min.js", import.meta.url)).size;
  assert.ok(min < full, `minified (${min}) should be smaller than full (${full})`);
  const css = readFileSync(new URL("../dist/editor.css", import.meta.url), "utf8");
  assert.ok(css.includes('[data-theme="dark"]'));
  assert.ok(css.includes('[data-theme="light"]'));
  assert.ok(css.includes(".tok-keyword"));
});

test("playground loads the shipped dist library (no dev server needed)", () => {
  const page = readFileSync(new URL("../playground/index.html", import.meta.url), "utf8");
  assert.ok(page.includes("../dist/editor.js"));
  assert.ok(page.includes("../dist/editor.css"));
  assert.ok(page.includes("CodeEditor.create"));
});

test("docs demo is self-contained (bundled lib identical to dist, no CDN script)", () => {
  const page = readFileSync(new URL("../docs/index.html", import.meta.url), "utf8");
  assert.ok(page.includes('src="lib/editor.min.js"'), "docs demo must load the bundled lib");
  assert.ok(page.includes('href="lib/editor.min.css"'), "docs demo must load the bundled css");
  assert.ok(!page.includes('<script src="https://cdn.jsdelivr.net'), "docs demo must not load scripts from the CDN");
  const distJs = readFileSync(new URL("../dist/editor.min.js", import.meta.url), "utf8");
  const docsJs = readFileSync(new URL("../docs/lib/editor.min.js", import.meta.url), "utf8");
  assert.equal(docsJs, distJs);
  const distCss = readFileSync(new URL("../dist/editor.min.css", import.meta.url), "utf8");
  const docsCss = readFileSync(new URL("../docs/lib/editor.min.css", import.meta.url), "utf8");
  assert.equal(docsCss, distCss);
});

test("no preview sandbox ever grants same-origin in the shipped bundle", () => {
  const dist = readFileSync(new URL("../dist/editor.js", import.meta.url), "utf8");
  assert.ok(dist.includes('sandbox'), "preview sandbox attribute expected");
  assert.ok(!/allow-scripts[^"']*allow-same-origin/.test(dist));
  assert.ok(!/setAttribute\(["']sandbox["'],\s*["'][^"']*allow-same-origin/.test(dist));
});

test("library has no runtime dependencies in package.json", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.deepEqual(pkg.dependencies || {}, {});
});

test("docs cover every public option and method (new features must update docs — no skipping)", () => {
  const api = readFileSync(new URL("../docs/api.html", import.meta.url), "utf8");
  const usage = readFileSync(new URL("../docs/usage.html", import.meta.url), "utf8");
  const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
  const options = ["language", "theme", "value", "lineNumbers", "tabSize", "readOnly",
    "preview", "previewMode", "previewDelay", "showStatusBar", "toolbar", "height",
    "autocomplete", "autoCloseBrackets", "bracketColorization", "minimap", "commandPalette"];
  const methods = ["getValue", "setValue", "getLanguage", "setLanguage", "getTheme", "setTheme",
    "setMinimap", "isMinimapEnabled", "focus", "blur", "clear", "refresh", "getCursorPosition",
    "setCursorPosition", "setReadOnly", "on", "off", "copy", "download", "toggleFullscreen",
    "isFullscreen", "destroy", "openCommandPalette", "closeCommandPalette", "registerCommand", "updatePreview"];
  const missing = [];
  for (const name of options.concat(methods)) if (!api.includes(name)) missing.push(name);
  assert.deepEqual(missing, [],
    "docs/api.html must document every public option/method; missing: " + missing.join(", "));
  for (const f of ["autocomplete", "autoCloseBrackets", "bracketColorization", "minimap", "commandPalette"])
    assert.ok(usage.includes(f), "docs/usage.html must document feature option: " + f);
  for (const f of ["autocomplete", "commandPalette", "minimap"])
    assert.ok(readme.includes(f), "README.md must document feature: " + f);
});
