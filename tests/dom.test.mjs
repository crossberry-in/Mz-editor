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

test("autocomplete: opens, filters, accepts with Enter; Ctrl+Space forces open", () => {
  const editor = CodeEditor.create({ element: "#a", language: "html", value: "<di" });
  const ta = editor.textarea;
  ta.focus();
  ta.selectionStart = ta.selectionEnd = 3;
  editor._updateAutocomplete(true);
  assert.equal(editor._ac.open, true);
  assert.ok(editor._ac.items.some((i) => i.label === "div"));
  assert.equal(editor._acPopup.hidden, false);
  keydown(ta, "Enter");
  assert.equal(editor.getValue(), "<div");
  assert.equal(editor._ac.open, false);

  editor.setValue("");
  ta.selectionStart = ta.selectionEnd = 0;
  keydown(ta, " ", { ctrlKey: true });
  assert.equal(editor._ac.open, true);
  editor.destroy();
});

test("snippets: tab-stops cycle through placeholders to $0", () => {
  const editor = CodeEditor.create({ element: "#a", language: "javascript", value: "fn" });
  const ta = editor.textarea;
  ta.focus();
  ta.selectionStart = ta.selectionEnd = 2;
  editor._updateAutocomplete(true);
  const idx = editor._ac.items.findIndex((i) => i.kind === "snippet" && i.label === "fn");
  assert.ok(idx >= 0, JSON.stringify(editor._ac.items.map((i) => i.label)));
  editor._ac.index = idx;
  editor._acceptAutocomplete();
  assert.ok(editor.getValue().startsWith("function name(args)"));
  assert.equal(ta.value.slice(ta.selectionStart, ta.selectionEnd), "name");
  keydown(ta, "Tab");
  assert.equal(ta.value.slice(ta.selectionStart, ta.selectionEnd), "args");
  keydown(ta, "Tab");
  assert.equal(ta.selectionStart, ta.selectionEnd);
  assert.equal(ta.selectionStart, editor.getValue().indexOf("\n\t") + 2);
  editor.destroy();
});

test("auto-close: brackets, quotes, skip-over, pair Enter/Backspace, HTML tags", () => {
  const editor = CodeEditor.create({ element: "#a", language: "javascript", value: "" });
  const ta = editor.textarea;
  ta.focus();

  ta.selectionStart = ta.selectionEnd = 0;
  keydown(ta, "(");
  assert.equal(editor.getValue(), "()");
  assert.equal(ta.selectionStart, 1);
  keydown(ta, ")");
  assert.equal(editor.getValue(), "()");
  assert.equal(ta.selectionStart, 2);

  editor.setValue("");
  ta.selectionStart = ta.selectionEnd = 0;
  keydown(ta, '"');
  assert.equal(editor.getValue(), '""');
  assert.equal(ta.selectionStart, 1);

  editor.setValue("{}");
  ta.selectionStart = ta.selectionEnd = 1;
  keydown(ta, "Enter");
  assert.equal(editor.getValue(), "{\n  \n}");
  assert.equal(ta.selectionStart, 4);

  editor.setValue("()");
  ta.selectionStart = ta.selectionEnd = 1;
  keydown(ta, "Backspace");
  assert.equal(editor.getValue(), "");
  editor.destroy();

  const html = CodeEditor.create({ element: "#a", language: "html", value: "<div" });
  html.textarea.focus();
  html.textarea.selectionStart = html.textarea.selectionEnd = 4;
  keydown(html.textarea, ">");
  assert.equal(html.getValue(), "<div></div>");
  assert.equal(html.textarea.selectionStart, 5);
  html.destroy();
});

test("line shortcuts: Ctrl+D duplicate, Alt+ArrowDown move", () => {
  const editor = CodeEditor.create({ element: "#a", language: "javascript", value: "a\nb\nc" });
  const ta = editor.textarea;
  ta.focus();
  ta.selectionStart = ta.selectionEnd = 0;
  keydown(ta, "d", { ctrlKey: true });
  assert.equal(editor.getValue(), "a\na\nb\nc");
  editor.setValue("a\nb\nc");
  ta.selectionStart = ta.selectionEnd = 0;
  keydown(ta, "ArrowDown", { altKey: true });
  assert.equal(editor.getValue(), "b\na\nc");
  editor.destroy();
});

test("command palette: opens, filters, runs built-in and custom commands", () => {
  let ran = 0;
  CodeEditor.registerCommand({ label: "My Test Command", run: () => { ran++; } });
  const editor = CodeEditor.create({ element: "#a", language: "javascript", value: "a\nb" });
  editor.textarea.focus();
  editor.openCommandPalette();
  assert.equal(editor._paletteEl.hidden, false);
  editor._paletteInput.value = "my test";
  editor._paletteInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  assert.ok(editor._palette.filtered.some((c) => c.label === "My Test Command"));
  keydown(editor._paletteInput, "Enter");
  assert.equal(ran, 1);
  assert.equal(editor._paletteEl.hidden, true);

  editor.setCursorPosition(1, 1);
  editor.openCommandPalette();
  editor._paletteInput.value = "duplicate";
  editor._paletteInput.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  keydown(editor._paletteInput, "Enter");
  assert.equal(editor.getValue(), "a\na\nb");
  editor.destroy();
});

test("go-to-line via search bar goto mode", () => {
  const editor = CodeEditor.create({ element: "#a", value: "one\ntwo\nthree" });
  editor.openSearch("goto");
  editor._findInput.value = "2";
  keydown(editor._findInput, "Enter");
  assert.deepEqual(editor.getCursorPosition(), { line: 2, column: 1 });
  editor.destroy();
});

test("minimap: built, toggled by setMinimap, bracket colors rendered", () => {
  const editor = CodeEditor.create({ element: "#c", language: "javascript", value: "f(x)\nlet y = (1 + 2);", minimap: true });
  assert.equal(editor.element.getAttribute("data-minimap"), "true");
  assert.ok(editor._minimapCanvas);
  assert.ok(editor._code.innerHTML.includes("mz-bracket-color-0"));
  editor.setMinimap(false);
  assert.equal(editor.element.getAttribute("data-minimap"), "false");
  assert.equal(editor.isMinimapEnabled(), false);
  editor.setMinimap(true);
  assert.equal(editor.isMinimapEnabled(), true);
  editor.destroy();
});

/* ---- CM5-parity layer (Phase 1 + 2) ---- */

test("change events carry change objects; changes batches inside operation()", () => {
  const editor = CodeEditor.create({ element: "#a", value: "one" });
  const seen = [];
  const batches = [];
  editor.on("change", (value, obj, ed) => seen.push({ value: value, obj: obj, same: ed === editor }));
  editor.on("changes", (batch) => batches.push(batch));
  editor.setValue("hello");
  assert.equal(seen.length, 1);
  assert.equal(seen[0].value, "hello");
  assert.equal(seen[0].obj.origin, "setValue");
  assert.deepEqual(seen[0].obj.text, ["hello"]);
  assert.equal(seen[0].same, true);
  assert.equal(batches.length, 1);
  assert.equal(batches[0][0].origin, "setValue");

  batches.length = 0;
  editor.operation((ed) => {
    ed.replaceRange("A", { line: 1, column: 1 });
    ed.replaceRange("B", { line: 1, column: 2 });
  });
  assert.equal(editor.getValue(), "ABhello");
  assert.equal(batches.length, 1, "one batched changes event per operation");
  assert.equal(batches[0].length, 2);
  editor.destroy();
});

test("beforeChange can cancel and transform programmatic and typed edits", () => {
  const editor = CodeEditor.create({ element: "#a", value: "ab" });
  editor.on("beforeChange", (obj) => {
    const txt = obj.text.join("\n");
    if (txt.indexOf("BAD") >= 0) obj.cancel = true;
    else if (txt === "x") obj.text = ["y"];
  });
  editor.replaceRange("BAD", { line: 1, column: 3 });
  assert.equal(editor.getValue(), "ab", "cancelled programmatic edit");
  editor.replaceRange("x", { line: 1, column: 3 });
  assert.equal(editor.getValue(), "aby", "transformed programmatic edit");

  const ta = editor.textarea;
  editor.setValue("aby");
  ta.value = "abyBAD";
  ta.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  assert.equal(editor.getValue(), "aby", "cancelled typed edit restored");
  ta.value = "abyx";
  ta.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  assert.equal(editor.getValue(), "abyy", "transformed typed edit");
  editor.destroy();
});

test("replaceRange accepts MZ Pos {line, column} and CM5-style {line, ch}", () => {
  const editor = CodeEditor.create({ element: "#a", value: "hello world" });
  editor.replaceRange("there", { line: 1, column: 7 }, { line: 1, column: 12 });
  assert.equal(editor.getValue(), "hello there");
  editor.replaceRange("!", { line: 1, ch: 11 });
  assert.equal(editor.getValue(), "hello there!");
  editor.destroy();
});

test("extraKeys and addKeyMap: function bindings, string commands, named commands", () => {
  const editor = CodeEditor.create({
    element: "#a", value: "one\ntwo\nthree",
    extraKeys: { "Ctrl-Alt-R": (ed) => ed.setValue("bound") }
  });
  keydown(editor.textarea, "r", { ctrlKey: true, altKey: true });
  assert.equal(editor.getValue(), "bound");

  editor.setValue("one\ntwo\nthree");
  editor.setCursorPosition(1, 1);
  editor.addKeyMap({ "Ctrl-Alt-D": "deleteLine" });
  keydown(editor.textarea, "d", { ctrlKey: true, altKey: true });
  assert.ok(editor.getValue().indexOf("one") < 0, "deleteLine removed first line: " + editor.getValue());

  editor.setValue("hello world");
  editor.setCursorPosition(1, 12);
  editor.addKeyMap({ "Ctrl-Alt-Left": "goWordLeft" });
  keydown(editor.textarea, "ArrowLeft", { ctrlKey: true, altKey: true });
  assert.equal(editor.textarea.selectionStart, 6);
  editor.destroy();
});

test("overwrite mode replaces characters and emits overwriteToggle", () => {
  const editor = CodeEditor.create({
    element: "#a", value: "ab",
    extraKeys: { "Ctrl-Alt-O": "toggleOverwrite" }
  });
  let toggles = 0;
  editor.on("overwriteToggle", (on) => { toggles++; assert.equal(on, true); });
  keydown(editor.textarea, "o", { ctrlKey: true, altKey: true });
  assert.equal(toggles, 1);
  editor.setCursorPosition(1, 1);
  keydown(editor.textarea, "x");
  assert.equal(editor.getValue(), "xb");
  editor.destroy();
});

test("gutter markers render and gutterClick fires", () => {
  const editor = CodeEditor.create({ element: "#a", value: "a\nb\nc" });
  editor.setGutterMarker(2, "lineNumbers", "my-dot");
  const slot = editor._gutterInner.children[1].querySelector(".mz-gutter-marker");
  assert.ok(slot.className.indexOf("my-dot") >= 0);
  assert.notEqual(slot.style.display, "none");

  let clicked = null;
  editor.on("gutterClick", (p) => { clicked = p; });
  editor._gutterInner.children[2].dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  assert.deepEqual(clicked, { line: 3, gutterId: "lineNumbers" });

  editor.clearGutterMarker(2);
  const slot2 = editor._gutterInner.children[1].querySelector(".mz-gutter-marker");
  assert.equal(slot2.style.display, "none");
  editor.destroy();
});

test("markText and setBookmark track edits", () => {
  const editor = CodeEditor.create({ element: "#a", value: "abcdef" });
  const mark = editor.markText({ line: 1, column: 2 }, { line: 1, column: 5 }, { className: "mz-test-mark" });
  assert.deepEqual(mark.find().from, { line: 1, column: 2 });
  assert.ok(editor._markersInner.innerHTML.indexOf("mz-test-mark") >= 0);
  editor.replaceRange("XX", { line: 1, column: 1 });
  assert.deepEqual(mark.find().from, { line: 1, column: 4 });
  assert.deepEqual(mark.find().to, { line: 1, column: 7 });
  mark.clear();
  assert.equal(editor._markersInner.innerHTML, "");

  editor.setValue("one\ntwo\nthree");
  const bm = editor.setBookmark({ line: 3, column: 2 });
  assert.deepEqual(bm.find(), { line: 3, column: 2 });
  editor.replaceRange("", { line: 1, column: 1 }, { line: 2, column: 1 });
  assert.deepEqual(bm.find(), { line: 2, column: 2 });
  bm.clear();
  editor.destroy();
});

test("placeholder and rulers render; trailing whitespace highlights", () => {
  const editor = CodeEditor.create({
    element: "#a", value: "", placeholder: "Type here", rulers: [4, 8],
    trailingWhitespace: true
  });
  assert.equal(editor._placeholderEl.hidden, false);
  assert.equal(editor._placeholderEl.textContent, "Type here");
  assert.equal(editor._rulersEl.childNodes.length, 2);
  editor.setValue("x  ");
  assert.equal(editor._placeholderEl.hidden, true);
  assert.ok(editor._code.innerHTML.indexOf("mz-tw") >= 0);
  editor.destroy();
});

test("linters render squiggles and gutter dots; clearLints removes them", async () => {
  const editor = CodeEditor.create({ element: "#a", value: "good", lintDelay: 5 });
  editor.registerLinter((code) => code.indexOf("bad") >= 0
    ? [{ from: { line: 1, column: 1 }, to: { line: 1, column: 4 }, message: "no bad", severity: "error" }]
    : []);
  editor.setValue("bad word");
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(editor._markersInner.innerHTML.indexOf("mz-lint-error") >= 0, "squiggle marker rendered");
  const slot = editor._gutterInner.children[0].querySelector(".mz-gutter-marker");
  assert.ok(slot.innerHTML.indexOf("mz-lint-dot-error") >= 0, "gutter dot rendered");
  editor.clearLints();
  assert.ok(editor._markersInner.innerHTML.indexOf("mz-lint") < 0);
  editor.destroy();
});

test("global linter via CodeEditor.registerLinter (language-scoped)", async () => {
  assert.equal(typeof CodeEditor.registerLinter, "function");
  CodeEditor.registerLinter(
    () => [{ from: { line: 1, column: 1 }, to: { line: 1, column: 2 }, message: "g", severity: "warning" }],
    "paritylang"
  );
  const editor = CodeEditor.create({ element: "#b", language: "paritylang", value: "x", lintDelay: 5 });
  editor.replaceRange("y", { line: 1, column: 2 });
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(editor._markersInner.innerHTML.indexOf("mz-lint-warning") >= 0);
  editor.destroy();
});

test("isClean / markClean track saved state", () => {
  const editor = CodeEditor.create({ element: "#a", value: "a" });
  assert.equal(editor.isClean(), true);
  editor.replaceRange("b", { line: 1, column: 2 });
  assert.equal(editor.isClean(), false);
  editor.markClean();
  assert.equal(editor.isClean(), true);
  editor.setValue("fresh");
  assert.equal(editor.isClean(), true, "setValue marks clean");
  editor.destroy();
});

test("getSearchCursor and CodeEditor.highlight", () => {
  const editor = CodeEditor.create({ element: "#a", value: "foo bar foo" });
  const cur = editor.getSearchCursor("foo");
  assert.equal(cur.findNext(), true);
  assert.deepEqual(cur.from(), { line: 1, column: 1 });
  assert.deepEqual(cur.to(), { line: 1, column: 4 });
  assert.equal(cur.findNext(), true);
  assert.deepEqual(cur.from(), { line: 1, column: 9 });
  editor.destroy();

  const js = CodeEditor.highlight("const x = 1;", "javascript");
  assert.ok(js.indexOf("tok-keyword") >= 0);
  const html = CodeEditor.highlight("<b>hi</b>", "html");
  assert.ok(html.indexOf("tok-tag") >= 0);
  assert.ok(html.indexOf("&lt;") >= 0);
});
