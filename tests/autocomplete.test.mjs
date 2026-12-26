import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const CodeEditor = require("../dist/editor.js");
const I = CodeEditor._internals;

function labels(text, offset, lang) {
  return I.getCompletions(text, offset, lang, {}).items.map((i) => i.label);
}

test("html: tag, closing tag and attribute contexts", () => {
  assert.equal(I.getCompletionContext("<di", 3, "html").kind, "tag");
  assert.ok(labels("<di", 3, "html").includes("div"));
  assert.equal(I.getCompletionContext("</di", 4, "html").subtype, "close");
  assert.ok(labels("</di", 4, "html").includes("div"));
  const attr = I.getCompletionContext('<div cl', 7, "html");
  assert.equal(attr.kind, "attribute");
  assert.equal(attr.tagName, "div");
  assert.ok(labels('<div cl', 7, "html").includes("class"));
  assert.ok(labels('<a hr', 5, "html").includes("href"));
});

test("css: property, value and selector contexts", () => {
  assert.ok(labels(".a{col", 6, "css").includes("color"));
  const val = I.getCompletionContext(".a{position: abs", 16, "css");
  assert.equal(val.kind, "css-value");
  assert.equal(val.property, "position");
  assert.ok(labels(".a{position: abs", 16, "css").includes("absolute"));
  assert.equal(I.getCompletionContext(".a:hover", 8, "css").kind, "css-selector");
});

test("javascript/mozhi: keywords, built-ins and member completion", () => {
  assert.ok(labels("fun", 3, "javascript").includes("function"));
  const member = I.getCompletionContext("console.l", 9, "javascript");
  assert.equal(member.kind, "member");
  assert.equal(member.objectName, "console");
  assert.ok(labels("console.l", 9, "javascript").includes("log"));
  assert.ok(labels("ec", 2, "mozhi").includes("echo"));
  assert.ok(labels("fn", 2, "mozhi").includes("fn"));
});

test("json: key context (typed + closed), value literals", () => {
  assert.equal(I.getCompletionContext('{"na', 4, "json").kind, "json-key");
  assert.ok(labels('{"na', 4, "json").includes("name"));
  assert.equal(I.getCompletionContext('{"name": "x', 11, "json").kind, "json-value");
  assert.ok(labels('{"a": tr', 8, "json").includes("true"));
  assert.ok(labels('{"a": fals', 10, "json").includes("false"));
});

test("plaintext/txt: document-word completion ranked by frequency", () => {
  const text = "banana band banana bandit b";
  const items = I.getCompletions(text, text.length, "plaintext", {}).items;
  assert.equal(items[0].label, "banana");
  assert.ok(items.some((i) => i.label === "bandit"));
});

test("expandSnippet: defaults, tab-stop order, $0 last", () => {
  const expanded = I.expandSnippet("fn ${1:name}(${2:args}) {\n\t$0\n}");
  assert.equal(expanded.text, "fn name(args) {\n\t\n}");
  assert.deepEqual(expanded.stops.map((s) => s.index), [1, 2, 0]);
  assert.equal(expanded.text.slice(expanded.stops[0].start, expanded.stops[0].end), "name");
  assert.equal(expanded.text.slice(expanded.stops[1].start, expanded.stops[1].end), "args");
});

test("htmlTagToClose: open tags only, void/self-closing excluded", () => {
  assert.equal(I.htmlTagToClose('<div class="x"', 15), "div");
  assert.equal(I.htmlTagToClose("<br", 3), null);
  assert.equal(I.htmlTagToClose("<div/", 5), null);
  assert.equal(I.htmlTagToClose("</div", 5), null);
  assert.equal(I.htmlTagToClose("no tags", 7), null);
});

test("formatDocument: JS braces and HTML tags", () => {
  assert.equal(
    I.formatDocument("if(x){\nfoo();\n}", 2, "javascript"),
    "if(x){\n  foo();\n}"
  );
  assert.equal(
    I.formatDocument("<div>\n<p>hi</p>\n</div>", 2, "html"),
    "<div>\n  <p>hi</p>\n</div>"
  );
});

test("line operations: duplicate, delete, move, case", () => {
  assert.equal(I.duplicateLines("a\nb", 0, 0).text, "a\na\nb");
  assert.equal(I.deleteLines("a\nb\nc", 0, 0).text, "b\nc");
  const moved = I.moveLines("a\nb\nc", 0, 0, 1);
  assert.equal(moved.text, "b\na\nc");
  assert.equal(moved.start, 2);
  assert.equal(I.moveLines("a\nb", 0, 0, -1).text, "a\nb");
  const upper = I.transformSelectionCase("aBc", 0, 3, true);
  assert.equal(upper.text, "ABC");
});

test("bracket depth map + colorized rendering", () => {
  const map = I.bracketDepthMap("(a[b])", "javascript");
  assert.equal(map[0], "mz-bracket-color-0");
  assert.equal(map[2], "mz-bracket-color-1");
  assert.equal(map[4], "mz-bracket-color-1");
  assert.equal(map[5], "mz-bracket-color-0");
  const html = I.renderHighlighted("f(x)", "javascript", { colorizeBrackets: true });
  assert.ok(html.includes("mz-bracket-color-0"));
  const plain = I.renderHighlighted("f(x)", "javascript", {});
  assert.ok(!plain.includes("mz-bracket-color"));
});
