import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const CodeEditor = require("../dist/editor.js");
const I = CodeEditor._internals;

function types(text, lang) {
  return I.tokenize(text, lang).map((t) => t.type + ":" + text.slice(t.start, t.end));
}
function hasType(text, lang, type) {
  return I.tokenize(text, lang).some((t) => t.type === type);
}

test("javascript: keywords, strings, numbers, comments, functions", () => {
  const src = 'const x = 42; // answer\nfoo("hi");';
  assert.ok(hasType(src, "javascript", "keyword"));
  assert.ok(hasType(src, "javascript", "number"));
  assert.ok(hasType(src, "javascript", "comment"));
  assert.ok(hasType(src, "javascript", "string"));
  assert.ok(types(src, "javascript").includes("function:foo"));
  assert.ok(types(src, "javascript").includes("keyword:const"));
});

test("mozhi: keywords, # comments, nested block comments", () => {
  assert.ok(types('fn main() { echo("hi") }', "mozhi").includes("keyword:fn"));
  assert.ok(hasType("# a comment\nlet x = 1", "mozhi", "comment"));
  assert.ok(hasType("/* outer /* inner */ still comment */ let y = 2", "mozhi", "comment"));
  assert.ok(types('echo("hi")', "mozhi").includes("function:echo"));
});

test("html: tags, attributes, strings, comments, doctype", () => {
  const src = '<!doctype html>\n<div class="box" id=main><!-- note -->Hi</div>';
  const list = types(src, "html");
  assert.ok(list.some((t) => t.startsWith("declaration:")), list.join(" | "));
  assert.ok(list.includes("tag:div"));
  assert.ok(list.includes("attribute:class"));
  assert.ok(list.includes("string:\"box\""));
  assert.ok(hasType(src, "html", "comment"));
});

test("css: selectors, properties, values, comments", () => {
  const src = "/* c */\n.card:hover {\n  color: #fff;\n  margin: 10px;\n}";
  const list = types(src, "css");
  assert.ok(list.some((t) => t.startsWith("selector:.card")), list.join(" | "));
  assert.ok(list.includes("property:color"));
  assert.ok(list.includes("property:margin"));
  assert.ok(list.includes("number:#fff"));
  assert.ok(list.includes("number:10px"));
  assert.ok(hasType(src, "css", "comment"));
});

test("json: keys are properties, values are strings/numbers/keywords", () => {
  const src = '{"name": "mz", "count": 3, "ok": true}';
  const list = types(src, "json");
  assert.ok(list.includes('property:"name"'));
  assert.ok(list.includes('string:"mz"'));
  assert.ok(list.includes("number:3"));
  assert.ok(list.includes("keyword:true"));
});

test("rendering escapes HTML (no raw markup from user code)", () => {
  const html = I.renderHighlighted("<script>alert(1)</script>", "html");
  assert.ok(!html.includes("<script>"), html);
  assert.ok(html.includes("&lt;"));
  const plain = I.renderHighlighted("a <b> & c", "plaintext");
  assert.equal(plain, "a &lt;b&gt; &amp; c");
});

test("escapeHtml escapes all five characters in safe order", () => {
  assert.equal(I.escapeHtml("&<>\"'"), "&amp;&lt;&gt;&quot;&#39;");
});

test("renderHighlighted wraps tokens and keeps offsets consistent", () => {
  const html = I.renderHighlighted("let x = 1;", "javascript");
  assert.ok(html.includes('class="tok-keyword"'));
  assert.ok(html.includes('class="tok-number"'));
  /* highlight ranges wrap without breaking tokens */
  const marked = I.renderHighlighted("hello world", "plaintext", {
    highlights: [{ start: 6, end: 11, className: "mz-mark" }],
  });
  assert.ok(marked.includes('class="mz-mark"'));
  assert.ok(marked.includes("world"));
});

test("unknown language falls back to plain tokens", () => {
  const toks = I.tokenize("anything <here>", "nope-lang");
  assert.equal(toks.length, 1);
  assert.equal(toks[0].type, "plain");
});
