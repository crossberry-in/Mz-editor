/*
 * DOM integration tests with jsdom (dev-only dependency; the library itself
 * has zero runtime dependencies). Covers instance independence, keyboard
 * editing, search & replace, bracket highlighting, preview sandboxing,
 * save/copy-adjacent flows, and destroy().
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { JSDOM } from "jsdom";

const dom = new JSDOM(
  "<!doctype html><body><div id='a'></div><div id='b'></div><div id='c'></div></body>",
  { url: "http://localhost/" }
);
global.window = dom.window;
global.document = dom.window.document;
global.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
dom.window.HTMLAnchorElement.prototype.click = function () {};

const require = createRequire(import.meta.url);
const CodeEditor = require("../dist/editor.js");

function keydown(el, key, opts) {
  el.dispatchEvent(new dom.window.KeyboardEvent("keydown",
    Object.assign({ key, bubbles: true, cancelable: true }, opts || {})));
}

test("multiple instances are fully independent", () => {
  const a = CodeEditor.create({ element: "#a", language: "javascript", value: "let a = 1" });
  const b = CodeEditor.create({ element: "#b", language: "html", value: "<p>b</p>", theme: "light" });
  assert.equal(a.getValue(), "let a = 1");
  assert.equal(b.getValue(), "<p>b</p>");
  a.setValue("changed");
  assert.equal(b.getValue(), "<p>b</p>");
  assert.equal(a.getTheme(), "dark");
  assert.equal(b.getTheme(), "light");
  assert.notEqual(a._findInput.id, b._findInput.id);
  a.destroy();
  b.destroy();
  assert.equal(document.getElementById("a").innerHTML, "");
});

test("change and cursorChange events fire; ready fires after create returns", async () => {
  const editor = CodeEditor.create({ element: "#a", value: "one\ntwo" });
  let ready = 0, changes = 0, cursors = [];
  editor.on("ready", () => ready++);
  editor.on("change", () => changes++);
  editor.on("cursorChange", (p) => cursors.push(p));
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(ready, 1);
  editor.setValue("three");
  assert.equal(changes, 1);
  editor.setCursorPosition(1, 3);
  assert.ok(cursors.length >= 1);
  assert.deepEqual(editor.getCursorPosition(), { line: 1, column: 3 });
  editor.destroy();
});

test("Tab inserts tabSize spaces; Shift+Tab dedents; Enter auto-indents", () => {
  const editor = CodeEditor.create({ element: "#a", language: "javascript", tabSize: 2, value: "x" });
  const ta = editor.textarea;
  ta.focus();
  ta.selectionStart = ta.selectionEnd = 1;
  keydown(ta, "Tab");
  assert.equal(editor.getValue(), "x  ");
  assert.equal(ta.selectionStart, 3);

  editor.setValue("  a\n  b");
  ta.selectionStart = 0; ta.selectionEnd = editor.getValue().length;
  keydown(ta, "Tab", { shiftKey: true });
  assert.equal(editor.getValue(), "a\nb");

  editor.setValue("if (x) {");
  ta.selectionStart = ta.selectionEnd = 8;
  keydown(ta, "Enter");
  assert.equal(editor.getValue(), "if (x) {\n  ");
  editor.destroy();
});

test("Ctrl+S downloads and emits save; Ctrl+/ toggles comments", () => {
  const editor = CodeEditor.create({ element: "#a", language: "javascript", value: "a\nb" });
  let saved = 0;
  editor.on("save", () => saved++);
  editor.textarea.focus();
  keydown(editor.textarea, "s", { ctrlKey: true });
  assert.equal(saved, 1);
  editor.textarea.selectionStart = 0;
  editor.textarea.selectionEnd = editor.getValue().length;
  keydown(editor.textarea, "/", { ctrlKey: true });
  assert.equal(editor.getValue(), "// a\n// b");
  editor.destroy();
});

test("search: find next cycles, replace one/all work", () => {
  const editor = CodeEditor.create({ element: "#a", value: "cat dog cat" });
  editor.openSearch("find");
  editor._findInput.value = "cat";
  editor._findInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  assert.equal(editor._search.matches.length, 2);
  const next = editor.findNext(1);
  assert.equal(next.index, 1);
  assert.equal(editor.textarea.selectionStart, 8);
  editor._replaceInput.value = "fox";
  assert.equal(editor.replaceCurrent(), true);
  assert.equal(editor.getValue(), "cat dog fox");
  assert.equal(editor.replaceAll(), 1);
  assert.equal(editor.getValue(), "fox dog fox");
  editor.destroy();
});

test("bracket matching highlights the pair at the cursor", () => {
  const editor = CodeEditor.create({ element: "#a", language: "javascript", value: "f(x)" });
  editor.setCursorPosition(1, 2); // on "("
  assert.deepEqual(editor._bracket, { start: 1, end: 3 });
  assert.ok(editor._code.innerHTML.includes("mz-bracket-match"));
  editor.destroy();
});

test("preview iframe is sandboxed with scripts only (never same-origin)", () => {
  const editor = CodeEditor.create({ element: "#c", language: "html", value: "<h1>Hi</h1>", preview: true });
  const sandbox = editor.previewFrame.getAttribute("sandbox");
  assert.equal(sandbox, "allow-scripts");
  assert.ok(!sandbox.includes("allow-same-origin"));
  assert.ok(editor.previewFrame.getAttribute("srcdoc").includes("<h1>Hi</h1>"));
  editor.setValue("<p>Updated</p>");
  editor.updatePreview();
  assert.ok(editor.previewFrame.getAttribute("srcdoc").includes("<p>Updated</p>"));
  editor.setPreviewMode("edit");
  assert.equal(editor.getPreviewMode(), "edit");
  editor.destroy();
});

test("readOnly, clear, language and theme switching, fullscreen fallback", () => {
  const editor = CodeEditor.create({ element: "#a", language: "mozhi", value: "echo(1)" });
  editor.setReadOnly(true);
  assert.equal(editor.textarea.readOnly, true);
  editor.setReadOnly(false);
  editor.setLanguage("json");
  assert.equal(editor.getLanguage(), "json");
  assert.equal(editor.element.getAttribute("data-language"), "json");
  editor.setTheme("light");
  assert.equal(editor.element.getAttribute("data-theme"), "light");
  editor.toggleFullscreen(); // jsdom has no Fullscreen API -> fallback class
  assert.ok(editor.isFullscreen());
  editor.toggleFullscreen();
  assert.ok(!editor.isFullscreen());
  editor.clear();
  assert.equal(editor.getValue(), "");
  editor.destroy();
});
