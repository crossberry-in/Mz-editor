import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const CodeEditor = require("../dist/editor.js");
const I = CodeEditor._internals;

test("findMatches: case-sensitive and insensitive", () => {
  const text = "One one ONE";
  assert.deepEqual(I.findMatches(text, "one", { caseSensitive: true }), [{ start: 4, end: 7 }]);
  assert.equal(I.findMatches(text, "one", { caseSensitive: false }).length, 3);
  assert.deepEqual(I.findMatches(text, "", {}), []);
  assert.deepEqual(I.findMatches(text, "missing", {}), []);
});

test("findMatchingBracket: forward, backward, nested, strings ignored", () => {
  const text = "a(b[c]d)e";
  assert.deepEqual(I.findMatchingBracket(text, 1, false), { start: 1, end: 7 });
  assert.deepEqual(I.findMatchingBracket(text, 7, false), { start: 1, end: 7 });
  assert.deepEqual(I.findMatchingBracket(text, 3, false), { start: 3, end: 5 });
  assert.equal(I.findMatchingBracket("no brackets", 2, false), null);
  /* bracket inside a string must be skipped */
  const withString = 'f("(", x)';
  assert.deepEqual(I.findMatchingBracket(withString, 1, false), { start: 1, end: 8 });
});

test("offsetToLineCol / lineColToOffset round-trip", () => {
  const text = "ab\ncde\nf";
  assert.deepEqual(I.offsetToLineCol(text, 0), { line: 1, column: 1 });
  assert.deepEqual(I.offsetToLineCol(text, 4), { line: 2, column: 2 });
  assert.deepEqual(I.offsetToLineCol(text, 8), { line: 3, column: 2 });
  assert.equal(I.lineColToOffset(text, 2, 3), 5);
  for (let off = 0; off <= text.length; off++) {
    const lc = I.offsetToLineCol(text, off);
    assert.equal(I.lineColToOffset(text, lc.line, lc.column), off);
  }
});

test("leadingIndent + computeAutoIndent", () => {
  assert.equal(I.leadingIndent("    x"), "    ");
  assert.equal(I.leadingIndent("x"), "");
  /* after an opener on the previous line */
  assert.equal(I.computeAutoIndent("if (x) {\n", 1, 2), "  ");
  /* dedent when the current line starts with a closer */
  assert.equal(I.computeAutoIndent("  if (x) {\n}", 1, 2), "  ");
  /* plain line keeps its indent */
  assert.equal(I.computeAutoIndent("  body\nnext", 1, 4), "  ");
  /* first line has no previous line */
  assert.equal(I.computeAutoIndent("x", 0, 2), "");
});

test("applyIndentToSelection: indent and dedent multiline selections", () => {
  const indented = I.applyIndentToSelection("a\nb", 0, 3, 2, false);
  assert.equal(indented.text, "  a\n  b");
  assert.equal(indented.end, 7);
  const dedented = I.applyIndentToSelection("  a\n  b", 0, 7, 2, true);
  assert.equal(dedented.text, "a\nb");
  /* selection ending at column 0 does not indent that last line */
  const toCol0 = I.applyIndentToSelection("a\nb", 0, 2, 2, false);
  assert.equal(toCol0.text, "  a\nb");
});

test("toggleLineComment: //, #, and round-trips", () => {
  const once = I.toggleLineComment("a\nb", 0, 3, "//", "");
  assert.equal(once.text, "// a\n// b");
  const twice = I.toggleLineComment(once.text, 0, once.text.length, "//", "");
  assert.equal(twice.text, "a\nb");
  const hash = I.toggleLineComment("echo(1)", 0, 7, "#", "");
  assert.equal(hash.text, "# echo(1)");
  const css = I.toggleLineComment("color: red;", 0, 11, "/*", "*/");
  const cssOff = I.toggleLineComment(css.text, 0, css.text.length, "/*", "*/");
  assert.equal(cssOff.text, "color: red;");
  assert.equal(I.commentPrefixFor("json"), null);
  assert.deepEqual(I.commentPrefixFor("mozhi"), { prefix: "#", suffix: "" });
});
