/*
 * Pure-engine tests for the CodeMirror-parity layer (Phase 1 + 2):
 * change objects, marker-range adjustment, word/group motion, the
 * SearchCursor, mixed-mode HTML tokenizing, trailing-whitespace and the
 * max-highlight-length cap. DOM-level behaviour lives in dom.test.mjs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const CodeEditor = require("../dist/editor.js");
const I = CodeEditor._internals;

test("computeChange: insert, replace, delete, multiline", () => {
  const ins = I.computeChange("abc", "abcXY", "input");
  assert.deepEqual(ins.text, ["XY"]);
  assert.deepEqual(ins.removed, [""]);
  assert.equal(ins.fromOffset, 3);
  assert.equal(ins.toOffset, 3);
  assert.equal(ins.origin, "input");
  assert.deepEqual(ins.from, { line: 1, column: 4 });

  const rep = I.computeChange("abcdef", "abXYef", "api");
  assert.deepEqual(rep.text, ["XY"]);
  assert.deepEqual(rep.removed, ["cd"]);
  assert.equal(rep.fromOffset, 2);
  assert.equal(rep.toOffset, 4);
  assert.deepEqual(rep.from, { line: 1, column: 3 });
  assert.deepEqual(rep.to, { line: 1, column: 5 });

  const del = I.computeChange("a\nb\nc", "a\nc", "delete");
  assert.deepEqual(del.text, [""]);
  assert.deepEqual(del.removed, ["b", ""]);
  assert.deepEqual(del.from, { line: 2, column: 1 });
  assert.deepEqual(del.to, { line: 3, column: 1 });

  const multi = I.computeChange("a\nb\nc", "a\nx\ny\nc", "input");
  assert.deepEqual(multi.text, ["x", "y"]);
  assert.deepEqual(multi.removed, ["b"]);

  const none = I.computeChange("same", "same", "input");
  assert.deepEqual(none.text, [""]);
  assert.deepEqual(none.removed, [""]);
  assert.equal(none.fromOffset, none.toOffset);
});

test("adjustRangeOffsets: before, after, overlap, swallowed", () => {
  assert.deepEqual(I.adjustRangeOffsets(0, 2, 5, 7, 3), [0, 2]);
  assert.deepEqual(I.adjustRangeOffsets(10, 12, 2, 4, 1), [9, 11]);
  assert.deepEqual(I.adjustRangeOffsets(3, 9, 2, 5, 4), [6, 10]);
  assert.deepEqual(I.adjustRangeOffsets(3, 4, 2, 6, 2), [4, 4]);
  /* insert exactly at range start: range shifts right (marker excludes text) */
  assert.deepEqual(I.adjustRangeOffsets(3, 5, 3, 3, 2), [5, 7]);
  /* insert exactly at range end: range unchanged */
  assert.deepEqual(I.adjustRangeOffsets(3, 5, 5, 5, 2), [3, 5]);
});

test("word and group motion offsets", () => {
  const text = "foo  bar_baz qux";
  assert.equal(I.wordLeftOffset(text, 16), 13);
  assert.equal(I.wordLeftOffset(text, 13), 5);
  assert.equal(I.wordRightOffset(text, 0), 3);
  assert.equal(I.wordRightOffset(text, 3), 12);
  assert.equal(I.wordLeftOffset(text, 0), 0);
  assert.equal(I.wordRightOffset(text, text.length), text.length);

  const grouped = "foo   ...bar";
  assert.equal(I.groupRightOffset(grouped, 0), 3);
  assert.equal(I.groupRightOffset(grouped, 3), 6);
  assert.equal(I.groupLeftOffset(grouped, 9), 6);
  assert.equal(I.groupLeftOffset(grouped, 6), 3);
});

test("createSearchCursor: string, regex, fromOffset, empty", () => {
  const cur = I.createSearchCursor("a foo b foo c", "foo");
  assert.equal(cur.matchCount(), 2);
  assert.equal(cur.findNext(), true);
  assert.deepEqual(cur.from(), { line: 1, column: 3 });
  assert.deepEqual(cur.to(), { line: 1, column: 6 });
  assert.equal(cur.findNext(), true);
  assert.deepEqual(cur.from(), { line: 1, column: 9 });
  assert.equal(cur.findNext(), false);
  assert.equal(cur.findPrevious(), true);
  assert.deepEqual(cur.from(), { line: 1, column: 3 });
  assert.equal(cur.findPrevious(), false);

  const fromMid = I.createSearchCursor("a foo b foo c", "foo", { fromOffset: 3 });
  assert.equal(fromMid.findNext(), true);
  assert.deepEqual(fromMid.from(), { line: 1, column: 9 });

  const re = I.createSearchCursor("fxo f0o", /f.o/);
  assert.equal(re.matchCount(), 2);

  const empty = I.createSearchCursor("abc", "");
  assert.equal(empty.matchCount(), 0);
  assert.equal(empty.findNext(), false);
  assert.equal(empty.from(), null);

  const ci = I.createSearchCursor("Foo foo", "FOO");
  assert.equal(ci.matchCount(), 2);
});

test("mixed-mode HTML: script/style bodies tokenize as JS/CSS", () => {
  const doc = "<html><script>const x = 1;</script><style>.a { color: red; }</style></html>";
  const toks = I.tokenize(doc, "html");
  function tokAt(pat) {
    const at = doc.indexOf(pat);
    assert.ok(at >= 0, pat + " present");
    const t = toks.find((tk) => tk.start <= at && at < tk.end);
    assert.ok(t, "token covers " + pat);
    return t;
  }
  const constTok = tokAt("const");
  assert.equal(constTok.type, "keyword");
  assert.equal(doc.slice(constTok.start, constTok.end), "const");
  const colorTok = tokAt("color");
  assert.notEqual(colorTok.type, "plain");
  assert.ok(doc.slice(colorTok.start, colorTok.end).indexOf("color") >= 0);
  const htmlTok = tokAt("<html>");
  assert.equal(htmlTok.type, "punctuation");

  assert.equal(I.htmlRegionAt(doc, doc.indexOf("const")), "javascript");
  assert.equal(I.htmlRegionAt(doc, doc.indexOf("color")), "css");
  assert.equal(I.htmlRegionAt(doc, 2), null);

  const tpl = '<script type="text/template">const</script>';
  assert.equal(I.htmlRegionAt(tpl, tpl.indexOf("const")), null);
});

test("mixed-mode completion contexts inside script/style", () => {
  const styleDoc = "<style>.x{col";
  const sCtx = I.getCompletionContext(styleDoc, styleDoc.length, "html");
  assert.ok(sCtx.kind.indexOf("css") === 0, "css context inside <style>, got " + sCtx.kind);
  const sLabels = I.getCompletions(styleDoc, styleDoc.length, "html", {}).items.map((i) => i.label);
  assert.ok(sLabels.includes("color"), "color suggested inside <style>: " + sLabels.slice(0, 5).join(","));

  const scriptDoc = "<script>cons";
  const jLabels = I.getCompletions(scriptDoc, scriptDoc.length, "html", {}).items.map((i) => i.label);
  assert.ok(jLabels.includes("console"), "console suggested inside <script>: " + jLabels.slice(0, 5).join(","));
});

test("renderHighlighted: trailing whitespace and max-highlight cap", () => {
  const tw = I.renderHighlighted("a  \nb ", "plaintext", { trailingWhitespace: true });
  assert.ok(tw.includes("mz-tw"), "trailing spaces wrapped");
  const noTw = I.renderHighlighted("a  \nb ", "plaintext", {});
  assert.ok(!noTw.includes("mz-tw"));

  const code = "const a=1;\nconst longName = value + value;\nconst b=2;";
  const capped = I.renderHighlighted(code, "javascript", { maxHighlightLength: 10 });
  assert.equal(capped.split("tok-keyword").length - 1, 2, "long line renders plain under cap");
  const full = I.renderHighlighted(code, "javascript", {});
  assert.equal(full.split("tok-keyword").length - 1, 3);
});

test("dist CSS ships the monokai and solarized themes", () => {
  const css = readFileSync(new URL("../dist/editor.css", import.meta.url), "utf8");
  assert.ok(css.includes('[data-theme="monokai"]'));
  assert.ok(css.includes('[data-theme="solarized"]'));
  assert.ok(css.includes(".mz-lint"));
  assert.ok(css.includes(".mz-gutter-marker"));
});
