/* MZ Editor v1.0.0 — reusable CDN code editor library.
 * Source: https://github.com/crossberry-in/Mz-editor
 * Mozhi-first core (src/mozhi/*.mz) with a JavaScript browser bridge (src/js/).
 * Built by scripts/build.mjs — edit src/, not dist/. */
(function (global) { "use strict";
/*
 * renderer.js — syntax tokenizers + highlighted rendering, and the pure
 * text-core helpers (search, bracket matching, indentation) that mirror the
 * reusable Mozhi core in src/mozhi/*.mz (utils.mz, tokenizer.mz,
 * indentation.mz, search.mz, brackets.mz).
 *
 * This file is the documented JavaScript bridge for the Mozhi core: the
 * browser cannot yet execute .mz/MZX directly, so the same logic (keyword
 * tables, escaping order, bracket pairs, indent rules) is implemented here
 * against the DOM-free token model below. Pure functions only — no DOM.
 */

/* ---------------- escaping ---------------- */

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/* ---------------- keyword tables (mirror src/mozhi/tokenizer.mz) ---------------- */

var MZ_KEYWORDS = {
  "let": 1, "const": 1, "fn": 1, "pub": 1, "return": 1, "if": 1, "else": 1,
  "while": 1, "for": 1, "in": 1, "break": 1, "continue": 1, "import": 1,
  "from": 1, "as": 1, "match": 1, "true": 1, "false": 1, "null": 1,
  "and": 1, "or": 1, "not": 1, "class": 1
};
var JS_KEYWORDS = {
  "const": 1, "let": 1, "var": 1, "function": 1, "return": 1, "if": 1,
  "else": 1, "for": 1, "while": 1, "do": 1, "switch": 1, "case": 1,
  "break": 1, "continue": 1, "new": 1, "delete": 1, "typeof": 1,
  "instanceof": 1, "in": 1, "of": 1, "class": 1, "extends": 1, "super": 1,
  "this": 1, "import": 1, "export": 1, "from": 1, "default": 1, "try": 1,
  "catch": 1, "finally": 1, "throw": 1, "async": 1, "await": 1, "yield": 1,
  "static": 1, "get": 1, "set": 1, "void": 1, "null": 1, "undefined": 1,
  "true": 1, "false": 1
};
var JSON_KEYWORDS = { "true": 1, "false": 1, "null": 1 };

function isDigit(ch) { return ch >= "0" && ch <= "9"; }
function isWordStart(ch) {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$";
}
function isWordChar(ch) { return isWordStart(ch) || isDigit(ch); }
function isSpace(ch) { return ch === " " || ch === "\t" || ch === "\n" || ch === "\r"; }

function pushToken(tokens, type, start, end) {
  if (end > start) tokens.push({ type: type, start: start, end: end });
}

/* Scan a quoted string starting at i (", ', or `). Returns index just past it. */
function scanString(text, i) {
  var quote = text[i];
  var j = i + 1;
  while (j < text.length) {
    var c = text[j];
    if (c === "\\") { j += 2; continue; }
    if (c === quote) return j + 1;
    if (c === "\n" && quote !== "`") return j; /* unterminated: stop before newline */
    j++;
  }
  return text.length;
}

/* JS / Mozhi shared scanner. Mozhi adds # line comments and nested block comments. */
function tokenizeJsLike(text, keywords, isMozhi) {
  var tokens = [];
  var i = 0;
  var n = text.length;
  var plainStart = -1;
  function flushPlain(upto) {
    if (plainStart >= 0 && upto > plainStart) pushToken(tokens, "plain", plainStart, upto);
    plainStart = -1;
  }
  while (i < n) {
    var c = text[i];
    var next = i + 1 < n ? text[i + 1] : "";
    /* comments */
    if (c === "/" && next === "/") {
      flushPlain(i);
      var e1 = text.indexOf("\n", i);
      if (e1 < 0) e1 = n;
      pushToken(tokens, "comment", i, e1); i = e1; continue;
    }
    if (c === "/" && next === "*") {
      flushPlain(i);
      var depth = 1, j = i + 2;
      while (j < n && depth > 0) {
        if (isMozhi && text[j] === "/" && text[j + 1] === "*") { depth++; j += 2; continue; }
        if (text[j] === "*" && text[j + 1] === "/") { depth--; j += 2; continue; }
        j++;
      }
      pushToken(tokens, "comment", i, j); i = j; continue;
    }
    if (isMozhi && c === "#") {
      flushPlain(i);
      var e2 = text.indexOf("\n", i);
      if (e2 < 0) e2 = n;
      pushToken(tokens, "comment", i, e2); i = e2; continue;
    }
    /* strings */
    if (c === '"' || c === "'" || c === "`") {
      flushPlain(i);
      var se = scanString(text, i);
      pushToken(tokens, "string", i, se); i = se; continue;
    }
    /* numbers */
    if (isDigit(c) || (c === "." && isDigit(next))) {
      flushPlain(i);
      var j2 = i;
      while (j2 < n && (isDigit(text[j2]) || text[j2] === "_")) j2++;
      if (text[j2] === "." && isDigit(text[j2 + 1])) {
        j2++;
        while (j2 < n && (isDigit(text[j2]) || text[j2] === "_")) j2++;
      }
      if (text[j2] === "e" || text[j2] === "E") {
        var k = j2 + 1;
        if (text[k] === "+" || text[k] === "-") k++;
        if (k < n && isDigit(text[k])) { j2 = k; while (j2 < n && isDigit(text[j2])) j2++; }
      }
      pushToken(tokens, "number", i, j2); i = j2; continue;
    }
    /* words */
    if (isWordStart(c)) {
      flushPlain(i);
      var j3 = i + 1;
      while (j3 < n && isWordChar(text[j3])) j3++;
      var word = text.slice(i, j3);
      var type = "plain";
      if (keywords[word]) type = "keyword";
      else {
        var k2 = j3;
        while (k2 < n && (text[k2] === " " || text[k2] === "\t")) k2++;
        if (text[k2] === "(") type = "function";
      }
      pushToken(tokens, type, i, j3); i = j3; continue;
    }
    /* operators (merge a run, longest common ops first via greedy run) */
    if ("+-*/%<>=!&|^~?".indexOf(c) >= 0) {
      flushPlain(i);
      var j4 = i + 1;
      while (j4 < n && "+-*/%<>=!&|^~?".indexOf(text[j4]) >= 0) {
        /* do not swallow a following // or /* comment start */
        if (text[j4] === "/" && (text[j4 + 1] === "/" || text[j4 + 1] === "*")) break;
        j4++;
      }
      pushToken(tokens, "operator", i, j4); i = j4; continue;
    }
    /* punctuation */
    if ("()[]{},;:.".indexOf(c) >= 0) {
      flushPlain(i);
      pushToken(tokens, "punctuation", i, i + 1); i++; continue;
    }
    /* whitespace / anything else: plain run */
    if (plainStart < 0) plainStart = i;
    i++;
  }
  flushPlain(n);
  return tokens;
}

function tokenizeHtml(text) {
  var tokens = [];
  var i = 0, n = text.length, plainStart = -1;
  function flushPlain(upto) {
    if (plainStart >= 0 && upto > plainStart) pushToken(tokens, "plain", plainStart, upto);
    plainStart = -1;
  }
  while (i < n) {
    if (text[i] !== "<") { if (plainStart < 0) plainStart = i; i++; continue; }
    if (text.startsWith("<!--", i)) {
      flushPlain(i);
      var ce = text.indexOf("-->", i + 4);
      ce = ce < 0 ? n : ce + 3;
      pushToken(tokens, "comment", i, ce); i = ce; continue;
    }
    var after = text[i + 1] || "";
    if (after === "!") {
      flushPlain(i);
      var de = text.indexOf(">", i);
      de = de < 0 ? n : de + 1;
      pushToken(tokens, "declaration", i, de); i = de; continue;
    }
    var nameAt = after === "/" ? i + 2 : i + 1;
    if (!isWordStart(text[nameAt] || "")) { if (plainStart < 0) plainStart = i; i++; continue; }
    flushPlain(i);
    pushToken(tokens, "punctuation", i, nameAt); /* < or </ */
    var j = nameAt;
    while (j < n && (isWordChar(text[j]) || text[j] === "-")) j++;
    pushToken(tokens, "tag", nameAt, j); i = j;
    /* inside tag */
    while (i < n) {
      var s = i;
      while (i < n && isSpace(text[i])) i++;
      pushToken(tokens, "plain", s, i);
      if (i >= n) break;
      if (text[i] === ">") { pushToken(tokens, "punctuation", i, i + 1); i++; break; }
      if (text[i] === "/" && text[i + 1] === ">") { pushToken(tokens, "punctuation", i, i + 2); i += 2; break; }
      if (text[i] === "/") { pushToken(tokens, "punctuation", i, i + 1); i++; continue; }
      /* attribute name */
      var a0 = i;
      while (i < n && !isSpace(text[i]) && text[i] !== "=" && text[i] !== ">" && text[i] !== "/") i++;
      if (i > a0) pushToken(tokens, "attribute", a0, i); else { pushToken(tokens, "punctuation", i, i + 1); i++; continue; }
      var s2 = i;
      while (i < n && (text[i] === " " || text[i] === "\t")) i++;
      pushToken(tokens, "plain", s2, i);
      if (text[i] === "=") {
        pushToken(tokens, "punctuation", i, i + 1); i++;
        var s3 = i;
        while (i < n && (text[i] === " " || text[i] === "\t")) i++;
        pushToken(tokens, "plain", s3, i);
        if (text[i] === '"' || text[i] === "'") {
          var se = scanString(text, i);
          pushToken(tokens, "string", i, se); i = se;
        } else {
          var v0 = i;
          while (i < n && !isSpace(text[i]) && text[i] !== ">") i++;
          pushToken(tokens, "value", v0, i);
        }
      }
    }
  }
  flushPlain(n);
  return tokens;
}

function tokenizeCss(text) {
  var tokens = [];
  var i = 0, n = text.length, depth = 0, expectProp = true;
  while (i < n) {
    var c = text[i];
    if (c === "/" && text[i + 1] === "*") {
      var ce = text.indexOf("*/", i + 2);
      ce = ce < 0 ? n : ce + 2;
      pushToken(tokens, "comment", i, ce); i = ce; continue;
    }
    if (c === '"' || c === "'") {
      var se = scanString(text, i);
      pushToken(tokens, depth > 0 ? "value" : "string", i, se); i = se; continue;
    }
    if (isSpace(c)) {
      var s0 = i;
      while (i < n && isSpace(text[i])) i++;
      pushToken(tokens, "plain", s0, i); continue;
    }
    if (depth === 0) {
      if (c === "{") { pushToken(tokens, "punctuation", i, i + 1); depth++; i++; expectProp = true; continue; }
      if (c === ";") { pushToken(tokens, "punctuation", i, i + 1); i++; continue; }
      /* selector chunk up to { */
      var brace = text.indexOf("{", i);
      var semi = text.indexOf(";", i);
      if (brace >= 0 && (semi < 0 || brace < semi)) {
        pushToken(tokens, "selector", i, brace); i = brace; continue;
      }
      /* at-rule line ending at ; (e.g. @import ...;) */
      if (semi >= 0) { pushToken(tokens, "selector", i, semi); i = semi; continue; }
      pushToken(tokens, "selector", i, n); i = n; continue;
    }
    /* inside a declaration block */
    if (c === "{") { pushToken(tokens, "punctuation", i, i + 1); depth++; i++; expectProp = true; continue; }
    if (c === "}") { pushToken(tokens, "punctuation", i, i + 1); depth--; i++; expectProp = true; continue; }
    if (c === ";" ) { pushToken(tokens, "punctuation", i, i + 1); i++; expectProp = true; continue; }
    if (c === ":") { pushToken(tokens, "punctuation", i, i + 1); i++; expectProp = false; continue; }
    if (c === "," || c === "(" || c === ")") { pushToken(tokens, "punctuation", i, i + 1); i++; continue; }
    if (c === "#") {
      var j = i + 1;
      while (j < n && /[0-9a-fA-F]/.test(text[j])) j++;
      if (j > i + 1) { pushToken(tokens, "number", i, j); i = j; continue; }
      pushToken(tokens, "value", i, i + 1); i++; continue;
    }
    if (isDigit(c) || (c === "." && isDigit(text[i + 1] || ""))) {
      var j2 = i;
      while (j2 < n && (isDigit(text[j2]) || text[j2] === ".")) j2++;
      while (j2 < n && /[a-zA-Z%]/.test(text[j2])) j2++; /* unit */
      pushToken(tokens, "number", i, j2); i = j2; continue;
    }
    if (isWordStart(c) || c === "-" || c === "@") {
      var j3 = i + 1;
      while (j3 < n && (isWordChar(text[j3]) || text[j3] === "-")) j3++;
      var k = j3;
      while (k < n && (text[k] === " " || text[k] === "\t")) k++;
      var type = expectProp && text[k] === ":" ? "property" : "value";
      pushToken(tokens, type, i, j3); i = j3; continue;
    }
    pushToken(tokens, "punctuation", i, i + 1); i++;
  }
  return tokens;
}

function tokenizeJson(text) {
  var tokens = [];
  var i = 0, n = text.length, plainStart = -1;
  function flushPlain(upto) {
    if (plainStart >= 0 && upto > plainStart) pushToken(tokens, "plain", plainStart, upto);
    plainStart = -1;
  }
  while (i < n) {
    var c = text[i];
    if (c === '"') {
      flushPlain(i);
      var se = scanString(text, i);
      var k = se;
      while (k < n && isSpace(text[k])) k++;
      pushToken(tokens, text[k] === ":" ? "property" : "string", i, se); i = se; continue;
    }
    if (isDigit(c) || (c === "-" && isDigit(text[i + 1] || ""))) {
      flushPlain(i);
      var j = i + 1;
      while (j < n && (isDigit(text[j]) || text[j] === "." || text[j] === "e" || text[j] === "E" || text[j] === "+" || text[j] === "-")) j++;
      pushToken(tokens, "number", i, j); i = j; continue;
    }
    if (isWordStart(c)) {
      flushPlain(i);
      var j2 = i + 1;
      while (j2 < n && isWordChar(text[j2])) j2++;
      pushToken(tokens, JSON_KEYWORDS[text.slice(i, j2)] ? "keyword" : "plain", i, j2); i = j2; continue;
    }
    if ("{}[],:".indexOf(c) >= 0) { flushPlain(i); pushToken(tokens, "punctuation", i, i + 1); i++; continue; }
    if (plainStart < 0) plainStart = i;
    i++;
  }
  flushPlain(n);
  return tokens;
}

var BUILTIN_TOKENIZERS = {
  html: tokenizeHtml,
  css: tokenizeCss,
  javascript: function (t) { return tokenizeJsLike(t, JS_KEYWORDS, false); },
  mozhi: function (t) { return tokenizeJsLike(t, MZ_KEYWORDS, true); },
  json: tokenizeJson
};

function tokenize(text, language, customTokenizer) {
  text = String(text == null ? "" : text);
  if (typeof customTokenizer === "function") {
    var raw = customTokenizer(text) || [];
    /* Normalize custom tokens ({type, text} or {type, start, end}) to ranges. */
    var out = [], pos = 0;
    for (var idx = 0; idx < raw.length; idx++) {
      var tk = raw[idx];
      var start = typeof tk.start === "number" ? tk.start : pos;
      var end = typeof tk.end === "number" ? tk.end : start + String(tk.text || "").length;
      if (start > pos && pos < text.length) out.push({ type: "plain", start: pos, end: Math.min(start, text.length) });
      if (end > start) out.push({ type: tk.type || "plain", start: start, end: end });
      pos = Math.max(pos, end);
    }
    if (pos < text.length) out.push({ type: "plain", start: pos, end: text.length });
    return out.length ? out : (text ? [{ type: "plain", start: 0, end: text.length }] : []);
  }
  var fn = BUILTIN_TOKENIZERS[language];
  if (fn) return fn(text);
  return text ? [{ type: "plain", start: 0, end: text.length }] : [];
}

/*
 * Render escaped, highlighted HTML for the <pre> overlay.
 * highlights: [{start, end, className}] — character ranges (search matches,
 * bracket pair) wrapped in extra spans without breaking token spans.
 */
function renderHighlighted(text, language, options) {
  text = String(text == null ? "" : text);
  options = options || {};
  var tokens = tokenize(text, language, options.customTokenizer);
  var ranges = (options.highlights || []).filter(function (r) {
    return r && r.end > r.start && r.start < text.length && r.end > 0;
  }).map(function (r) {
    return { start: Math.max(0, r.start), end: Math.min(text.length, r.end), className: r.className || "mz-mark" };
  });
  if (!text) return "";
  /* elementary segments between all boundaries */
  var points = { 0: 1, [text.length]: 1 };
  tokens.forEach(function (t) { points[t.start] = 1; points[t.end] = 1; });
  ranges.forEach(function (r) { points[r.start] = 1; points[r.end] = 1; });
  var bounds = Object.keys(points).map(Number).sort(function (a, b) { return a - b; });
  var ti = 0;
  var html = "";
  var runSig = null, runHtml = "";
  function flushRun() {
    if (runSig === null) return;
    var parts = runSig.split("|");
    var inner = runHtml;
    if (parts[0] && parts[0] !== "plain") inner = '<span class="tok-' + parts[0] + '">' + inner + "</span>";
    for (var c = 1; c < parts.length; c++) if (parts[c]) inner = '<span class="' + parts[c] + '">' + inner + "</span>";
    html += inner;
    runSig = null; runHtml = "";
  }
  for (var b = 0; b < bounds.length - 1; b++) {
    var a = bounds[b], z = bounds[b + 1];
    if (z <= a) continue;
    while (ti < tokens.length && tokens[ti].end <= a) ti++;
    var tokType = ti < tokens.length && tokens[ti].start <= a && a < tokens[ti].end ? tokens[ti].type : "plain";
    var classes = ranges.filter(function (r) { return r.start <= a && a < r.end; })
      .map(function (r) { return r.className; }).sort().join(" ");
    var sig = tokType + "|" + classes;
    if (sig !== runSig) { flushRun(); runSig = sig; }
    runHtml += escapeHtml(text.slice(a, z));
  }
  flushRun();
  return html;
}

/* ---------------- pure text core (mirrors src/mozhi/*.mz) ---------------- */

function offsetToLineCol(text, offset) {
  offset = Math.max(0, Math.min(offset, text.length));
  var line = 1, lineStart = 0;
  for (var i = 0; i < offset; i++) if (text[i] === "\n") { line++; lineStart = i + 1; }
  return { line: line, column: offset - lineStart + 1 };
}

function lineColToOffset(text, line, column) {
  var lines = text.split("\n");
  line = Math.max(1, Math.min(line, lines.length));
  var off = 0;
  for (var i = 0; i < line - 1; i++) off += lines[i].length + 1;
  return off + Math.max(0, Math.min(column - 1, lines[line - 1].length));
}

function findMatches(text, query, options) {
  options = options || {};
  if (!query) return [];
  var caseSensitive = !!options.caseSensitive;
  var hay = caseSensitive ? text : text.toLowerCase();
  var needle = caseSensitive ? query : query.toLowerCase();
  var out = [], idx = hay.indexOf(needle);
  while (idx >= 0) {
    out.push({ start: idx, end: idx + needle.length });
    idx = hay.indexOf(needle, idx + Math.max(1, needle.length));
  }
  return out;
}

var BRACKET_PAIRS = { "(": ")", "[": "]", "{": "}", "<": ">" };
var BRACKET_CLOSE_FOR = { ")": "(", "]": "[", "}": "{", ">": "<" };

function findMatchingBracket(text, offset, isMozhi) {
  if (!text) return null;
  function skipAt(i, dir) {
    /* returns index just past a string/comment when scanning starts inside one */
    var c = text[i];
    if (c === '"' || c === "'" || c === "`") {
      var e = scanString(text, i);
      return dir > 0 ? e - 1 : i + 1;
    }
    return i;
  }
  function bracketAt(pos) {
    if (pos < 0 || pos >= text.length) return "";
    var c = text[pos];
    return BRACKET_PAIRS[c] || BRACKET_CLOSE_FOR[c] ? c : "";
  }
  /* only treat < > as brackets when they look like pair candidates handled by caller */
  var candidates = [offset, offset - 1];
  for (var ci = 0; ci < candidates.length; ci++) {
    var start = candidates[ci];
    var ch = bracketAt(start);
    if (!ch || ch === "<" || ch === ">") continue;
    if (BRACKET_PAIRS[ch]) {
      var closeCh = BRACKET_PAIRS[ch], depth = 0;
      for (var i = start; i < text.length; i++) {
        var c2 = text[i];
        if (c2 === '"' || c2 === "'" || c2 === "`" || (c2 === "/" && text[i + 1] === "/") ||
            (c2 === "/" && text[i + 1] === "*") || (isMozhi && c2 === "#")) {
          i = skipAt(i, 1); continue;
        }
        if (c2 === ch) depth++;
        else if (c2 === closeCh) { depth--; if (depth === 0) return { start: start, end: i }; }
      }
      return null;
    }
    if (BRACKET_CLOSE_FOR[ch]) {
      var openCh = BRACKET_CLOSE_FOR[ch], depth2 = 0;
      for (var j = start; j >= 0; j--) {
        var c3 = text[j];
        if (c3 === ch) depth2++;
        else if (c3 === openCh) { depth2--; if (depth2 === 0) return { start: j, end: start }; }
      }
      return null;
    }
  }
  return null;
}

function leadingIndent(line) {
  var m = /^[ \t]*/.exec(line);
  return m ? m[0] : "";
}

function indentUnit(tabSize, sample) {
  if (sample && sample.indexOf("\t") >= 0) return "\t";
  var n = Math.max(1, tabSize || 2), s = "";
  for (var i = 0; i < n; i++) s += " ";
  return s;
}

function removeOneIndent(indent, unit) {
  if (unit && indent.length >= unit.length && indent.slice(indent.length - unit.length) === unit) {
    return indent.slice(0, indent.length - unit.length);
  }
  return indent.slice(0, Math.max(0, indent.length - 1));
}

/* Mirror of src/mozhi/indentation.mz: next-line indent from the previous
   non-blank line, +1 level after an opener, -1 when the current line
   starts with a closer. */
function computeAutoIndent(text, lineIndex, tabSize) {
  var lines = text.split("\n");
  var current = lines[lineIndex] || "";
  var prev = "";
  for (var i = lineIndex - 1; i >= 0; i--) {
    if (lines[i].trim() !== "") { prev = lines[i]; break; }
  }
  if (!prev) return "";
  var unit = indentUnit(tabSize, leadingIndent(prev));
  var indent = leadingIndent(prev);
  var trimmedPrev = prev.trim();
  var last = trimmedPrev[trimmedPrev.length - 1];
  if (last === "{" || last === "(" || last === "[") indent += unit;
  var trimmedCur = current.trim();
  var first = trimmedCur[0];
  if (first === "}" || first === ")" || first === "]") {
    indent = removeOneIndent(indent, unit);
  }
  return indent;
}

/*
 * Indent/dedent every line touched by [start, end). Returns the new text and
 * adjusted selection. Lines are touched from start's line through end's line,
 * except that a selection ending exactly at column 0 does not touch that line.
 */
function applyIndentToSelection(text, start, end, tabSize, dedent) {
  var lines = text.split("\n");
  var startLC = offsetToLineCol(text, start);
  var endLC = offsetToLineCol(text, end);
  var firstLine = startLC.line - 1;
  var lastLine = endLC.line - 1;
  if (end > start && endLC.column === 1) lastLine -= 1;
  if (lastLine < firstLine) lastLine = firstLine;
  var unit = indentUnit(tabSize, "");
  var offsetDeltaBeforeSelection = 0;
  var totalDelta = 0;
  var changedFirstLineDelta = 0;
  for (var li = firstLine; li <= lastLine; li++) {
    var line = lines[li];
    var newLine = line;
    if (dedent) {
      if (line.startsWith(unit)) newLine = line.slice(unit.length);
      else if (line[0] === "\t") newLine = line.slice(1);
      else {
        var spaces = 0;
        while (spaces < line.length && line[spaces] === " " && spaces < tabSize) spaces++;
        newLine = line.slice(spaces);
      }
    } else {
      newLine = unit + line;
    }
    var delta = newLine.length - line.length;
    if (li === firstLine) changedFirstLineDelta = delta;
    if (li < firstLine) offsetDeltaBeforeSelection += delta;
    totalDelta += delta;
    lines[li] = newLine;
  }
  var newStart = start;
  var startLineStart = lineColToOffset(text, startLC.line, 1);
  if (changedFirstLineDelta > 0) {
    newStart = start > startLineStart ? start + changedFirstLineDelta : start + offsetDeltaBeforeSelection;
  } else if (changedFirstLineDelta < 0) {
    newStart = Math.max(startLineStart, start + changedFirstLineDelta);
  }
  return {
    text: lines.join("\n"),
    start: newStart,
    end: Math.max(newStart, end + totalDelta)
  };
}

/* Toggle a line-comment prefix (e.g. "//", "#", "<!-- ... -->") on touched lines. */
function toggleLineComment(text, start, end, prefix, suffix) {
  if (!prefix) return { text: text, start: start, end: end };
  suffix = suffix || "";
  var lines = text.split("\n");
  var startLine = offsetToLineCol(text, start).line - 1;
  var endLC = offsetToLineCol(text, end);
  var lastLine = endLC.line - 1;
  if (end > start && endLC.column === 1) lastLine -= 1;
  if (lastLine < startLine) lastLine = startLine;
  var marker = prefix + (suffix ? "" : " ");
  var allCommented = true, anyContent = false;
  for (var li = startLine; li <= lastLine; li++) {
    var trimmed = lines[li].trim();
    if (!trimmed) continue;
    anyContent = true;
    if (trimmed.indexOf(prefix) !== 0) allCommented = false;
  }
  if (!anyContent) return { text: text, start: start, end: end };
  var totalDelta = 0, firstDelta = 0;
  for (var lj = startLine; lj <= lastLine; lj++) {
    var line = lines[lj];
    if (!line.trim()) continue;
    var indent = leadingIndent(line);
    var rest = line.slice(indent.length);
    var newLine;
    if (allCommented) {
      rest = rest.slice(prefix.length);
      if (!suffix && rest[0] === " ") rest = rest.slice(1);
      if (suffix && rest.endsWith(suffix)) {
        rest = rest.slice(0, rest.length - suffix.length);
        if (rest[rest.length - 1] === " ") rest = rest.slice(0, rest.length - 1);
      }
      newLine = indent + rest;
    } else {
      newLine = indent + marker + rest + (suffix ? " " + suffix : "");
    }
    if (lj === startLine) firstDelta = newLine.length - line.length;
    totalDelta += newLine.length - line.length;
    lines[lj] = newLine;
  }
  var newStart = Math.max(0, start + firstDelta);
  return { text: lines.join("\n"), start: newStart, end: Math.max(newStart, end + totalDelta) };
}

function commentPrefixFor(language) {
  switch (language) {
    case "javascript": return { prefix: "//", suffix: "" };
    case "mozhi": return { prefix: "#", suffix: "" };
    case "css": return { prefix: "/*", suffix: "*/" };
    case "html": return { prefix: "<!--", suffix: "-->" };
    default: return null;
  }
}

/*
 * editor.js — MzEditor instance: DOM structure, textarea + <pre> overlay,
 * gutter, active line, status bar and the public instance API.
 * Keyboard/search/preview behaviour lives in events.js / preview.js as
 * prototype methods (concatenated into one scope at build time).
 */

var MZ_DEFAULTS = {
  language: "html",
  theme: "dark",
  value: "",
  lineNumbers: true,
  tabSize: 2,
  readOnly: false,
  preview: false,
  previewMode: "split", /* "split" | "edit" */
  previewDelay: 400,
  showStatusBar: true,
  toolbar: false,
  height: null
};

var MZ_EXTENSIONS = {
  html: "html", css: "css", javascript: "js", json: "json",
  mozhi: "mz", plaintext: "txt"
};

function mzNormalizeOptions(options) {
  var o = {};
  for (var k in MZ_DEFAULTS) o[k] = MZ_DEFAULTS[k];
  if (options) for (var k2 in options) if (options[k2] !== undefined) o[k2] = options[k2];
  o.tabSize = Math.max(1, parseInt(o.tabSize, 10) || 2);
  o.previewDelay = Math.max(0, parseInt(o.previewDelay, 10) || 0);
  if (o.previewMode !== "edit") o.previewMode = "split";
  return o;
}

var MZ_INSTANCE_COUNTER = 0;

function MzEditor(element, options) {
  if (typeof document === "undefined") {
    throw new Error("MzEditor requires a browser DOM.");
  }
  this._uid = ++MZ_INSTANCE_COUNTER;
  this.options = mzNormalizeOptions(options);
  this.language = this.options.language;
  this.theme = this.options.theme;
  this._listeners = {};
  this._boundListeners = [];
  this._abort = typeof AbortController !== "undefined" ? new AbortController() : null;
  this._search = { query: "", replace: "", caseSensitive: false, matches: [], current: -1, open: false };
  this._bracket = null;
  this._gutterLineCount = 0;
  this._lineHeightPxCache = 0;
  this._previewTimer = 0;
  this._destroyed = false;

  /* ---- resolve host element (selector, container, or existing textarea) ---- */
  var host = element;
  if (typeof host === "string") host = document.querySelector(host);
  if (!host) throw new Error("MzEditor: element not found: " + String(element));

  this._adoptedTextarea = null;
  this._host = host;
  var initialValue = this.options.value || "";

  if (host.tagName === "TEXTAREA") {
    this._adoptedTextarea = host;
    if (!initialValue) initialValue = host.value || "";
  } else {
    var inner = host.querySelector ? host.querySelector("textarea") : null;
    if (inner) {
      this._adoptedTextarea = inner;
      if (!initialValue) initialValue = inner.value || "";
    } else if (!initialValue && host.textContent && host.textContent.trim()) {
      initialValue = host.textContent.replace(/^\n+/, "");
    }
  }

  /* ---- build DOM ---- */
  var wrapper = document.createElement("div");
  wrapper.className = "mz-editor";
  wrapper.setAttribute("data-theme", this.theme);
  wrapper.setAttribute("data-language", this.language);
  wrapper.setAttribute("data-readonly", this.options.readOnly ? "true" : "false");
  wrapper.setAttribute("data-preview-mode", this.options.previewMode);
  if (this.options.height != null) {
    wrapper.style.height = typeof this.options.height === "number" ? this.options.height + "px" : String(this.options.height);
  }
  this.element = wrapper;

  var showToolbar = this.options.toolbar || this.options.preview;
  if (showToolbar) {
    var toolbar = document.createElement("div");
    toolbar.className = "mz-editor-toolbar";
    this._toolbar = toolbar;
    var spacer = document.createElement("span");
    spacer.className = "mz-spacer";
    toolbar.appendChild(spacer);
    wrapper.appendChild(toolbar);
  } else {
    this._toolbar = null;
  }

  var body = document.createElement("div");
  body.className = "mz-editor-body";
  wrapper.appendChild(body);
  this._body = body;

  if (this.options.lineNumbers) {
    var gutter = document.createElement("div");
    gutter.className = "mz-gutter";
    gutter.setAttribute("aria-hidden", "true");
    var gutterInner = document.createElement("div");
    gutterInner.className = "mz-gutter-inner";
    gutter.appendChild(gutterInner);
    body.appendChild(gutter);
    this._gutter = gutter;
    this._gutterInner = gutterInner;
  } else {
    this._gutter = null;
    this._gutterInner = null;
  }

  var scroll = document.createElement("div");
  scroll.className = "mz-scroll";
  body.appendChild(scroll);
  this._scrollPane = scroll;

  var activeLine = document.createElement("div");
  activeLine.className = "mz-active-line";
  scroll.appendChild(activeLine);
  this._activeLine = activeLine;

  var pre = document.createElement("pre");
  pre.className = "mz-highlight";
  pre.setAttribute("aria-hidden", "true");
  var code = document.createElement("code");
  pre.appendChild(code);
  scroll.appendChild(pre);
  this._pre = pre;
  this._code = code;

  var textarea = this._adoptedTextarea || document.createElement("textarea");
  textarea.className = "mz-textarea";
  textarea.setAttribute("spellcheck", "false");
  textarea.setAttribute("autocapitalize", "off");
  textarea.setAttribute("autocorrect", "off");
  textarea.setAttribute("autocomplete", "off");
  textarea.setAttribute("aria-label", "Code editor");
  textarea.style.tabSize = String(this.options.tabSize);
  code.style.tabSize = String(this.options.tabSize);
  textarea.readOnly = !!this.options.readOnly;
  scroll.appendChild(textarea);
  this.textarea = textarea;

  if (this.options.preview) {
    var iframe = document.createElement("iframe");
    iframe.className = "mz-preview";
    iframe.title = "Live preview (runs untrusted code with scripts only)";
    /* Security: scripts allowed, same-origin intentionally NOT granted. */
    iframe.setAttribute("sandbox", "allow-scripts");
    body.appendChild(iframe);
    this.previewFrame = iframe;
  } else {
    this.previewFrame = null;
  }

  /* search & replace bar (built here, wired in events.js) */
  var searchbar = document.createElement("div");
  searchbar.className = "mz-searchbar";
  searchbar.hidden = true;
  wrapper.appendChild(searchbar);
  this._searchbar = searchbar;

  if (this.options.showStatusBar) {
    var status = document.createElement("div");
    status.className = "mz-statusbar";
    status.innerHTML =
      '<span>Ln <b class="mz-status-line">1</b>, Col <b class="mz-status-col">1</b></span>' +
      '<span>Lines <b class="mz-status-lines">0</b></span>' +
      '<span>Chars <b class="mz-status-chars">0</b></span>' +
      '<span class="mz-spacer"></span>' +
      '<span class="mz-status-lang"></span>' +
      '<span>MZ Editor</span>';
    wrapper.appendChild(status);
    this._statusbar = status;
  } else {
    this._statusbar = null;
  }

  /* ---- mount ---- */
  if (this._adoptedTextarea && this._adoptedTextarea.parentNode) {
    if (this._host.tagName === "TEXTAREA") {
      this._host.parentNode.insertBefore(wrapper, this._host);
    } else {
      this._host.appendChild(wrapper);
    }
  } else {
    host.appendChild(wrapper);
  }

  textarea.value = initialValue;

  this._buildToolbarButtons();
  this._buildSearchbar();
  this._bindEvents();
  if (typeof ResizeObserver !== "undefined") {
    this._resizeObserver = new ResizeObserver(function () {
      this._lineHeightPxCache = 0;
      this._positionActiveLine();
      this._syncScroll();
    }.bind(this));
    this._resizeObserver.observe(body);
  }

  this.refresh();
  if (this.previewFrame) this.updatePreview();

  var self = this;
  /* Defer "ready" so listeners attached right after create() still receive it. */
  var ready = function () { self._emit("ready", self); };
  if (typeof queueMicrotask === "function") queueMicrotask(ready);
  else setTimeout(ready, 0);
}

/* ---------------- public API ---------------- */

MzEditor.prototype.getValue = function () { return this.textarea.value; };

MzEditor.prototype.setValue = function (value) {
  this.textarea.value = value == null ? "" : String(value);
  this._search.matches = [];
  this.refresh();
  this._emit("change", this.getValue());
  return this;
};

MzEditor.prototype.getLanguage = function () { return this.language; };

MzEditor.prototype.setLanguage = function (language) {
  this.language = String(language || "plaintext");
  this.element.setAttribute("data-language", this.language);
  this._updateStats();
  this.refresh();
  return this;
};

MzEditor.prototype.getTheme = function () { return this.theme; };

MzEditor.prototype.setTheme = function (theme) {
  this.theme = String(theme || "dark");
  this.element.setAttribute("data-theme", this.theme);
  return this;
};

MzEditor.prototype.focus = function () { this.textarea.focus(); return this; };

MzEditor.prototype.blur = function () { this.textarea.blur(); return this; };

MzEditor.prototype.clear = function () { return this.setValue(""); };

MzEditor.prototype.refresh = function () {
  this._renderGutter();
  this._renderHighlight();
  this._syncScroll();
  this._positionActiveLine();
  this._updateStats();
  this._syncCursor(false);
  return this;
};

MzEditor.prototype.getCursorPosition = function () {
  return offsetToLineCol(this.textarea.value, this.textarea.selectionStart || 0);
};

MzEditor.prototype.setCursorPosition = function (line, column) {
  var off = lineColToOffset(this.textarea.value, line || 1, column || 1);
  this.textarea.selectionStart = this.textarea.selectionEnd = off;
  this._syncCursor(true);
  return this;
};

MzEditor.prototype.setReadOnly = function (readOnly) {
  this.options.readOnly = !!readOnly;
  this.textarea.readOnly = !!readOnly;
  this.element.setAttribute("data-readonly", readOnly ? "true" : "false");
  return this;
};

MzEditor.prototype.on = function (event, callback) {
  if (typeof callback !== "function") throw new TypeError("MzEditor.on: callback must be a function");
  (this._listeners[event] || (this._listeners[event] = [])).push(callback);
  return this;
};

MzEditor.prototype.off = function (event, callback) {
  var list = this._listeners[event];
  if (!list) return this;
  if (!callback) { this._listeners[event] = []; return this; }
  this._listeners[event] = list.filter(function (fn) { return fn !== callback; });
  return this;
};

MzEditor.prototype._emit = function (event, payload) {
  var list = this._listeners[event];
  if (!list) return;
  list.slice().forEach(function (fn) {
    try { fn(payload); } catch (err) { /* listener errors must not break the editor */ }
  });
};

MzEditor.prototype.copy = function () {
  var value = this.getValue();
  var ta = this.textarea;
  var restoreStart = ta.selectionStart, restoreEnd = ta.selectionEnd;
  function restore() {
    try { ta.selectionStart = restoreStart; ta.selectionEnd = restoreEnd; } catch (e) { /* noop */ }
  }
  if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(value).then(function () { restore(); return true; })
      .catch(function () { return fallbackCopy(); });
  }
  return Promise.resolve(fallbackCopy());
  function fallbackCopy() {
    try {
      ta.select();
      var ok = document.execCommand("copy");
      restore();
      return !!ok;
    } catch (e) { restore(); return false; }
  }
};

MzEditor.prototype.download = function (filename) {
  var ext = MZ_EXTENSIONS[this.language] || "txt";
  var name = filename || ("code." + ext);
  var blob = new Blob([this.getValue()], { type: "text/plain;charset=utf-8" });
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  this._emit("save", this.getValue());
  return name;
};

MzEditor.prototype.toggleFullscreen = function () {
  var el = this.element;
  var doc = document;
  try {
    if (!doc.fullscreenElement) {
      if (el.requestFullscreen) { var p = el.requestFullscreen(); if (p && p.catch) p.catch(function () {}); return this; }
      throw new Error("fullscreen unavailable");
    }
    if (doc.exitFullscreen) { var q = doc.exitFullscreen(); if (q && q.catch) q.catch(function () {}); }
  } catch (e) {
    el.classList.toggle("mz-fallback-fullscreen");
    this._lineHeightPxCache = 0;
    this.refresh();
  }
  return this;
};

MzEditor.prototype.isFullscreen = function () {
  return !!(document.fullscreenElement === this.element || this.element.classList.contains("mz-fallback-fullscreen"));
};

MzEditor.prototype.destroy = function () {
  if (this._destroyed) return this;
  this._destroyed = true;
  if (this._previewTimer) clearTimeout(this._previewTimer);
  if (this._resizeObserver) this._resizeObserver.disconnect();
  if (this._boundListeners) {
    this._boundListeners.forEach(function (entry) {
      try { entry.target.removeEventListener(entry.type, entry.handler); } catch (e) { /* noop */ }
    });
    this._boundListeners = [];
  }
  if (this._abort) this._abort.abort();
  this._listeners = {};
  var value = this.textarea.value;
  if (document.fullscreenElement === this.element && document.exitFullscreen) document.exitFullscreen();
  if (this._adoptedTextarea) {
    this._adoptedTextarea.value = value;
    this._adoptedTextarea.classList.remove("mz-textarea");
    if (this._host.tagName === "TEXTAREA") {
      this._host.parentNode.insertBefore(this._adoptedTextarea, this.element);
      this.element.remove();
    } else {
      this._host.appendChild(this._adoptedTextarea);
      this.element.remove();
    }
  } else {
    if (this._host.tagName !== "TEXTAREA") this._host.textContent = "";
    this.element.remove();
  }
  return this;
};

/* ---------------- rendering internals ---------------- */

MzEditor.prototype._customTokenizer = function () {
  var def = (typeof getLanguageDefinition === "function") ? getLanguageDefinition(this.language) : null;
  return def && typeof def.tokenizer === "function" ? def.tokenizer : null;
};

MzEditor.prototype._highlightRanges = function () {
  var ranges = [];
  if (this._search.open && this._search.matches.length) {
    var self = this;
    this._search.matches.slice(0, 500).forEach(function (m, idx) {
      ranges.push({ start: m.start, end: m.end, className: idx === self._search.current ? "mz-mark mz-mark-current" : "mz-mark" });
    });
  }
  if (this._bracket) {
    ranges.push({ start: this._bracket.start, end: this._bracket.start + 1, className: "mz-bracket-match" });
    ranges.push({ start: this._bracket.end, end: this._bracket.end + 1, className: "mz-bracket-match" });
  }
  return ranges;
};

MzEditor.prototype._renderHighlight = function () {
  var html = renderHighlighted(this.textarea.value, this.language, {
    highlights: this._highlightRanges(),
    customTokenizer: this._customTokenizer()
  });
  this._code.innerHTML = html + "\n";
  this._syncScroll();
};

MzEditor.prototype._renderGutter = function () {
  if (!this._gutterInner) return;
  var count = this.textarea.value.split("\n").length;
  if (count !== this._gutterLineCount) {
    var html = "";
    for (var i = 1; i <= count; i++) html += '<div class="mz-gutter-line">' + i + "</div>";
    this._gutterInner.innerHTML = html;
    this._gutterLineCount = count;
  }
  var line = this.getCursorPosition().line;
  var children = this._gutterInner.children;
  for (var j = 0; j < children.length; j++) {
    children[j].classList.toggle("current", j === line - 1);
  }
};

MzEditor.prototype._lineHeightPx = function () {
  if (this._lineHeightPxCache > 0) return this._lineHeightPxCache;
  var cs = getComputedStyle(this.textarea);
  var lh = parseFloat(cs.lineHeight);
  if (!lh || isNaN(lh)) lh = (parseFloat(cs.fontSize) || 14) * 1.55;
  this._lineHeightPxCache = Math.round(lh * 100) / 100;
  return this._lineHeightPxCache;
};

MzEditor.prototype._syncScroll = function () {
  var ta = this.textarea;
  this._code.style.transform = "translate(" + (-ta.scrollLeft) + "px," + (-ta.scrollTop) + "px)";
  if (this._gutterInner) this._gutterInner.style.transform = "translateY(" + (-ta.scrollTop) + "px)";
  this._positionActiveLine();
};

MzEditor.prototype._positionActiveLine = function () {
  if (!this._activeLine || !this.textarea.isConnected) return;
  var lh = this._lineHeightPx();
  var line = this.getCursorPosition().line;
  var top = 12 + (line - 1) * lh - this.textarea.scrollTop;
  this._activeLine.style.top = top + "px";
  this._activeLine.style.height = lh + "px";
};

MzEditor.prototype._updateStats = function () {
  if (!this._statusbar) return;
  var value = this.textarea.value;
  var pos = this.getCursorPosition();
  function set(cls, txt) {
    var el = this._statusbar.querySelector(cls);
    if (el) el.textContent = txt;
  }
  set.call(this, ".mz-status-line", String(pos.line));
  set.call(this, ".mz-status-col", String(pos.column));
  set.call(this, ".mz-status-lines", String(value ? value.split("\n").length : 1));
  set.call(this, ".mz-status-chars", String(value.length));
  set.call(this, ".mz-status-lang", this.language);
};

MzEditor.prototype._syncCursor = function (emit) {
  var pos = this.getCursorPosition();
  var pair = findMatchingBracket(this.textarea.value, this.textarea.selectionStart || 0, this.language === "mozhi");
  var pairKey = pair ? pair.start + "-" + pair.end : "";
  var prevKey = this._bracket ? this._bracket.start + "-" + this._bracket.end : "";
  if (pairKey !== prevKey) {
    this._bracket = pair;
    this._renderHighlight();
  }
  this._positionActiveLine();
  this._renderGutter();
  this._updateStats();
  if (emit) this._emit("cursorChange", { line: pos.line, column: pos.column, offset: this.textarea.selectionStart || 0 });
};

/* Replace a range while preserving the native undo stack where supported. */
MzEditor.prototype._replaceRange = function (start, end, text, selStart, selEnd) {
  var ta = this.textarea;
  if (typeof ta.setRangeText === "function") {
    ta.setRangeText(text, start, end, "end");
  } else {
    ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
  }
  ta.selectionStart = selStart;
  ta.selectionEnd = selEnd == null ? selStart : selEnd;
};

/*
 * events.js — keyboard handling (Tab, auto-indent, shortcuts), search &
 * replace UI, and toolbar wiring. Prototype methods on MzEditor.
 */

MzEditor.prototype._on = function (target, type, handler, opts) {
  var options = {};
  if (opts) for (var k in opts) options[k] = opts[k];
  var signal = this._abort ? this._abort.signal : null;
  if (signal) options.signal = signal;
  try {
    target.addEventListener(type, handler, options);
  } catch (e) {
    /* Some DOM implementations reject a foreign AbortSignal. Fall back to
       a plain registration and remove it manually in destroy(). */
    delete options.signal;
    target.addEventListener(type, handler, options);
    this._boundListeners.push({ target: target, type: type, handler: handler });
  }
  return handler;
};

MzEditor.prototype._buildToolbarButtons = function () {
  if (!this._toolbar) return;
  var self = this;
  function makeButton(label, title, handler) {
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.title = title;
    self._on(b, "click", function () { handler(); });
    return b;
  }
  if (this.options.preview) {
    this._toolbar.appendChild(makeButton("Refresh preview", "Re-run the preview now", function () { self.updatePreview(); }));
  }
  this._toolbar.appendChild(makeButton("Search", "Find and replace (Ctrl+F)", function () { self.openSearch("find"); }));
  this._toolbar.appendChild(makeButton("Copy", "Copy all code to the clipboard", function () { self.copy(); }));
  this._toolbar.appendChild(makeButton("Fullscreen", "Toggle fullscreen (Esc to exit)", function () { self.toggleFullscreen(); }));
};

MzEditor.prototype._buildSearchbar = function () {
  var bar = this._searchbar;
  var self = this;
  function input(id, placeholder) {
    var el = document.createElement("input");
    /* Unique per instance: multiple editors on one page must not collide. */
    el.id = id + "-" + self._uid;
    el.type = "text";
    el.placeholder = placeholder;
    el.setAttribute("aria-label", placeholder);
    el.autocomplete = "off";
    el.spellcheck = false;
    return el;
  }
  function button(label, title, handler) {
    var b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.title = title;
    self._on(b, "click", handler);
    return b;
  }
  var findInput = input("mz-find-input", "Find");
  var replaceInput = input("mz-replace-input", "Replace");
  replaceInput.style.display = "none";

  var caseLabel = document.createElement("label");
  var caseBox = document.createElement("input");
  caseBox.type = "checkbox";
  caseBox.id = "mz-case-sensitive-" + self._uid;
  caseLabel.appendChild(caseBox);
  caseLabel.appendChild(document.createTextNode("Aa"));

  var count = document.createElement("span");
  count.className = "mz-match-count";

  this._findInput = findInput;
  this._replaceInput = replaceInput;
  this._caseBox = caseBox;
  this._matchCount = count;
  this._replaceControls = [];
  this._replaceButton = button("Replace", "Replace the current match", function () { self.replaceCurrent(); });
  this._replaceAllButton = button("Replace all", "Replace every match", function () { self.replaceAll(); });
  this._replaceControls = [replaceInput, this._replaceButton, this._replaceAllButton];

  bar.appendChild(findInput);
  bar.appendChild(count);
  bar.appendChild(button("↑ Prev", "Previous match (Shift+Enter)", function () { self.findNext(-1); }));
  bar.appendChild(button("↓ Next", "Next match (Enter)", function () { self.findNext(1); }));
  bar.appendChild(this._replaceButton);
  bar.appendChild(this._replaceAllButton);
  bar.appendChild(replaceInput);
  bar.appendChild(caseLabel);
  bar.appendChild(button("✕", "Close (Esc)", function () { self.closeSearch(); }));

  this._on(findInput, "input", function () { self._search.query = findInput.value; self._refreshMatches(true); });
  this._on(findInput, "keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); self.findNext(e.shiftKey ? -1 : 1); }
    if (e.key === "Escape") { e.preventDefault(); self.closeSearch(); }
  });
  this._on(replaceInput, "keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); self.replaceCurrent(); }
    if (e.key === "Escape") { e.preventDefault(); self.closeSearch(); }
  });
  this._on(caseBox, "change", function () {
    self._search.caseSensitive = caseBox.checked;
    self._refreshMatches(true);
  });
};

/* ---------------- search & replace ---------------- */

MzEditor.prototype.openSearch = function (mode) {
  this._search.open = true;
  this._searchbar.hidden = false;
  var replaceMode = mode === "replace";
  this._replaceControls.forEach(function (el) { el.style.display = replaceMode ? "" : "none"; });
  this._search.query = this._findInput.value;
  this._refreshMatches(true);
  this._findInput.focus();
  this._findInput.select();
  return this;
};

MzEditor.prototype.closeSearch = function () {
  this._search.open = false;
  this._searchbar.hidden = true;
  this._search.matches = [];
  this._renderHighlight();
  this._matchCount.textContent = "";
  this.textarea.focus();
  return this;
};

MzEditor.prototype._refreshMatches = function (resetCurrent) {
  var query = this._findInput ? this._findInput.value : this._search.query;
  this._search.query = query || "";
  this._search.caseSensitive = this._caseBox ? this._caseBox.checked : this._search.caseSensitive;
  this._search.matches = query
    ? findMatches(this.textarea.value, query, { caseSensitive: this._search.caseSensitive })
    : [];
  if (!this._search.matches.length) {
    this._search.current = -1;
    this._matchCount.textContent = query ? "No results" : "";
  } else {
    if (resetCurrent) {
      var cursor = this.textarea.selectionStart || 0;
      var idx = this._search.matches.findIndex(function (m) { return m.start >= cursor; });
      this._search.current = idx >= 0 ? idx : 0;
    }
    if (this._search.current >= this._search.matches.length) this._search.current = 0;
    this._matchCount.textContent = (this._search.current + 1) + " of " + this._search.matches.length;
  }
  this._renderHighlight();
};

MzEditor.prototype._selectMatch = function () {
  var m = this._search.matches[this._search.current];
  if (!m) return;
  var ta = this.textarea;
  ta.selectionStart = m.start;
  ta.selectionEnd = m.end;
  /* keep the match visible */
  var lh = this._lineHeightPx();
  var line = offsetToLineCol(ta.value, m.start).line;
  var top = (line - 1) * lh;
  if (top < ta.scrollTop) ta.scrollTop = top - lh;
  else if (top + lh > ta.scrollTop + ta.clientHeight) ta.scrollTop = top - ta.clientHeight + lh * 2;
  this._matchCount.textContent = (this._search.current + 1) + " of " + this._search.matches.length;
  this._renderHighlight();
  this._syncCursor(true);
};

MzEditor.prototype.findNext = function (direction) {
  if (!this._search.open) this.openSearch("find");
  if (!this._search.matches.length) this._refreshMatches(true);
  if (!this._search.matches.length) return null;
  var dir = direction < 0 ? -1 : 1;
  var n = this._search.matches.length;
  this._search.current = ((this._search.current + dir) % n + n) % n;
  this._selectMatch();
  var m = this._search.matches[this._search.current];
  return { start: m.start, end: m.end, index: this._search.current };
};

MzEditor.prototype.replaceCurrent = function () {
  this._refreshMatches(false);
  var m = this._search.matches[this._search.current];
  if (!m) return false;
  var replacement = this._replaceInput.value;
  this._replaceRange(m.start, m.end, replacement, m.start, m.start + replacement.length);
  this._afterEdit();
  this._refreshMatches(false);
  this._selectMatch();
  return true;
};

MzEditor.prototype.replaceAll = function () {
  var query = this._findInput.value;
  var replacement = this._replaceInput.value;
  if (!query) return 0;
  var matches = findMatches(this.textarea.value, query, { caseSensitive: this._search.caseSensitive });
  if (!matches.length) return 0;
  var value = this.textarea.value;
  var out = "", last = 0;
  matches.forEach(function (m) { out += value.slice(last, m.start) + replacement; last = m.end; });
  out += value.slice(last);
  var cursor = Math.min(this.textarea.selectionStart || 0, out.length);
  this._replaceRange(0, value.length, out, cursor, cursor);
  this._afterEdit();
  this._refreshMatches(true);
  return matches.length;
};

MzEditor.prototype._afterEdit = function () {
  this._renderGutter();
  this._renderHighlight();
  this._syncCursor(false);
  this._emit("change", this.getValue());
  if (this.options.preview) this._schedulePreview();
};

/* ---------------- event binding ---------------- */

MzEditor.prototype._bindEvents = function () {
  var self = this;
  var ta = this.textarea;

  this._on(ta, "input", function () {
    if (self._search.open) self._refreshMatches(false);
    else self._renderHighlight();
    self._syncCursor(false);
    self._emit("change", self.getValue());
    if (self.options.preview) self._schedulePreview();
  });

  this._on(ta, "scroll", function () { self._syncScroll(); }, { passive: true });
  this._on(ta, "keyup", function () { self._syncCursor(true); });
  this._on(ta, "click", function () { self._syncCursor(true); });
  this._on(ta, "focus", function () { self._syncCursor(true); });
  this._on(ta, "select", function () { self._syncCursor(true); });

  this._on(document, "fullscreenchange", function () {
    self._lineHeightPxCache = 0;
    self.refresh();
  });

  this._on(ta, "keydown", function (e) {
    var mod = e.ctrlKey || e.metaKey;
    var start = ta.selectionStart || 0;
    var end = ta.selectionEnd || 0;

    if (e.key === "Tab") {
      if (ta.readOnly) return;
      e.preventDefault();
      var multiline = ta.value.slice(start, end).indexOf("\n") >= 0;
      if (e.shiftKey || multiline) {
        var res = applyIndentToSelection(ta.value, start, end, self.options.tabSize, e.shiftKey);
        if (res.text !== ta.value) {
          /* One whole-range replacement keeps this as a single undo step. */
          self._replaceRange(0, ta.value.length, res.text, res.start, res.end);
          self._afterEdit();
        }
      } else {
        var unit = indentUnit(self.options.tabSize, leadingIndent(currentLineText(ta.value, start)));
        self._replaceRange(start, end, unit, start + unit.length, start + unit.length);
        self._afterEdit();
      }
      return;
    }

    if (e.key === "Enter" && !ta.readOnly) {
      var pos = offsetToLineCol(ta.value, start);
      /* Pressing Enter splits the current line: base the new line's indent
         on the text before the cursor (same rules as computeAutoIndent,
         mirrored in src/mozhi/indentation.mz). */
      var splitLineStart = lineColToOffset(ta.value, pos.line, 1);
      var beforeCursor = ta.value.slice(splitLineStart, start);
      var indent = leadingIndent(beforeCursor);
      var unit = indentUnit(self.options.tabSize, indent);
      var trimmedBefore = beforeCursor.trim();
      var lastCh = trimmedBefore[trimmedBefore.length - 1];
      if (lastCh === "{" || lastCh === "(" || lastCh === "[") indent += unit;
      var afterCursor = ta.value.slice(end, ta.value.indexOf("\n", end) < 0 ? ta.value.length : ta.value.indexOf("\n", end)).trim();
      var firstCh = afterCursor[0];
      if (firstCh === "}" || firstCh === ")" || firstCh === "]") {
        indent = removeOneIndent(indent, unit);
      }
      var currentLineStart = lineColToOffset(ta.value, pos.line, 1);
      var beforeCursorOnLine = ta.value.slice(currentLineStart, start);
      /* If the cursor sits inside existing indentation, Enter should not
         duplicate it: when everything before the cursor is whitespace,
         that whitespace stays with the previous line and we insert
         newline + computed indent only. */
      e.preventDefault();
      /* Trim trailing whitespace left on the current line before the cursor
         when the rest of the line before cursor is only indentation. */
      var insertText = "\n" + indent;
      var selStart = start, selEnd = end;
      if (/^[ \t]*$/.test(beforeCursorOnLine)) {
        /* keep existing indent on the old line; move full computed indent down */
        insertText = "\n" + indent;
      }
      self._replaceRange(selStart, selEnd, insertText, selStart + insertText.length, selStart + insertText.length);
      self._afterEdit();
      return;
    }

    if (mod && (e.key === "s" || e.key === "S")) {
      e.preventDefault();
      self.download(); /* emits "save" */
      return;
    }
    if (mod && (e.key === "f" || e.key === "F")) {
      e.preventDefault();
      self.openSearch("find");
      return;
    }
    if (mod && (e.key === "h" || e.key === "H")) {
      e.preventDefault();
      self.openSearch("replace");
      return;
    }
    if (mod && (e.key === "g" || e.key === "G")) {
      e.preventDefault();
      self.findNext(e.shiftKey ? -1 : 1);
      return;
    }
    if (mod && e.key === "/") {
      if (ta.readOnly) return;
      e.preventDefault();
      var spec = commentPrefixFor(self.language);
      if (!spec) return;
      var res2 = toggleLineComment(ta.value, start, end, spec.prefix, spec.suffix);
      if (res2.text !== ta.value) {
        self._replaceRange(0, ta.value.length, res2.text, res2.start, res2.end);
        self._afterEdit();
      }
      return;
    }
    if (e.key === "Escape") {
      if (self._search.open) { e.preventDefault(); self.closeSearch(); }
      else if (self.element.classList.contains("mz-fallback-fullscreen")) {
        self.element.classList.remove("mz-fallback-fullscreen");
        self.refresh();
      }
    }
  });

  function currentLineText(text, offset) {
    var lc = offsetToLineCol(text, offset);
    return text.split("\n")[lc.line - 1] || "";
  }
};

/*
 * preview.js — sandboxed live preview.
 *
 * SECURITY: previewed code is UNTRUSTED. The iframe is created with
 * sandbox="allow-scripts" only — never "allow-same-origin" — so preview
 * scripts cannot access the host page, its DOM, or its storage.
 * There is deliberately no option to relax this for the default preview.
 */

MzEditor.prototype.setPreviewMode = function (mode) {
  this.options.previewMode = mode === "edit" ? "edit" : "split";
  this.element.setAttribute("data-preview-mode", this.options.previewMode);
  if (this.options.previewMode === "split") this.updatePreview();
  return this;
};

MzEditor.prototype.getPreviewMode = function () { return this.options.previewMode; };

MzEditor.prototype._schedulePreview = function () {
  if (!this.options.preview || !this.previewFrame) return;
  if (this.options.previewMode === "edit") return;
  if (this._previewTimer) clearTimeout(this._previewTimer);
  var self = this;
  this._previewTimer = setTimeout(function () { self.updatePreview(); }, this.options.previewDelay);
};

MzEditor.prototype._buildPreviewDocument = function () {
  var value = this.getValue();
  if (this.language === "javascript") {
    /* Neutralize an accidental </script> in user code. */
    var safe = value.replace(/<\/script/gi, "<\\/script");
    return "<!doctype html><html><head><meta charset=\"utf-8\"></head><body><script>" + safe + "<\/script></body></html>";
  }
  if (this.language === "css") {
    return "<!doctype html><html><head><meta charset=\"utf-8\"><style>body{font-family:system-ui,sans-serif}" +
      value.replace(/<\/style/gi, "<\\/style") +
      "</style></head><body></body></html>";
  }
  /* html (and everything else): treated as a full/partial HTML document. */
  return value;
};

MzEditor.prototype.updatePreview = function () {
  if (!this.options.preview || !this.previewFrame) return this;
  if (this.options.previewMode === "edit") return this;
  var doc = this._buildPreviewDocument();
  /* srcdoc keeps everything local: no network, no server round-trip. */
  this.previewFrame.setAttribute("srcdoc", doc);
  return this;
};

MzEditor.prototype.refreshPreview = MzEditor.prototype.updatePreview;

/*
 * api.js — public CodeEditor global, factory, and the language extension API.
 */

/* Language registry: name -> { tokenizer?: fn(text) -> [{type, text|start,end}] }.
   Built-in languages (html, css, javascript, mozhi, json) have fast paths in
   renderer.js; registering the same name overrides its tokenizer. */
var MZ_LANGUAGE_REGISTRY = {};

function getLanguageDefinition(name) {
  return MZ_LANGUAGE_REGISTRY[String(name || "").toLowerCase()] || null;
}

function listLanguages() {
  var names = ["html", "css", "javascript", "mozhi", "json"];
  Object.keys(MZ_LANGUAGE_REGISTRY).forEach(function (name) {
    if (names.indexOf(name) < 0) names.push(name);
  });
  return names;
}

var CodeEditor = {
  version: "1.0.0",

  /*
   * CodeEditor.create({
   *   element: "#editor",      // selector, element, or existing <textarea>
   *   language: "html",        // html | css | javascript | mozhi | json | custom
   *   theme: "dark",           // dark | light | contrast (custom themes via CSS)
   *   value: "...",            // initial content
   *   preview: false,          // sandboxed live preview pane
   *   previewMode: "split",    // "split" | "edit"
   *   previewDelay: 400,       // ms debounce for preview updates
   *   lineNumbers: true,
   *   tabSize: 2,
   *   readOnly: false,
   *   showStatusBar: true,
   *   toolbar: false,          // built-in toolbar (auto-enabled when preview)
   *   height: null             // e.g. 480 or "480px"; default fills the parent
   * })
   */
  create: function (options) {
    if (typeof document === "undefined") {
      throw new Error("CodeEditor.create requires a browser DOM (document is undefined).");
    }
    options = options || {};
    if (!options.element) {
      throw new TypeError("CodeEditor.create: options.element is required (selector, element, or <textarea>).");
    }
    return new MzEditor(options.element, options);
  },

  /* Register (or override) a language tokenizer for highlighting. */
  registerLanguage: function (name, definition) {
    if (!name || typeof name !== "string") {
      throw new TypeError("CodeEditor.registerLanguage: name must be a non-empty string.");
    }
    if (!definition || typeof definition.tokenizer !== "function") {
      throw new TypeError("CodeEditor.registerLanguage: definition.tokenizer must be a function.");
    }
    MZ_LANGUAGE_REGISTRY[name.toLowerCase()] = { tokenizer: definition.tokenizer };
    return CodeEditor;
  },

  languages: function () { return listLanguages(); },

  /* Internal helpers, exposed for tests and advanced integrations.
     Not part of the stable public API. */
  _internals: {
    Editor: MzEditor,
    escapeHtml: escapeHtml,
    tokenize: function (text, language) {
      var def = getLanguageDefinition(language);
      return tokenize(text, language, def ? def.tokenizer : null);
    },
    renderHighlighted: renderHighlighted,
    findMatches: findMatches,
    findMatchingBracket: findMatchingBracket,
    offsetToLineCol: offsetToLineCol,
    lineColToOffset: lineColToOffset,
    leadingIndent: leadingIndent,
    computeAutoIndent: computeAutoIndent,
    applyIndentToSelection: applyIndentToSelection,
    toggleLineComment: toggleLineComment,
    commentPrefixFor: commentPrefixFor,
    tokenizeHtml: tokenizeHtml,
    tokenizeCss: tokenizeCss,
    tokenizeJson: tokenizeJson,
    defaults: MZ_DEFAULTS
  }
};

if (typeof window !== "undefined") {
  window.CodeEditor = CodeEditor;
} else if (typeof globalThis !== "undefined") {
  globalThis.CodeEditor = CodeEditor;
}

if (typeof module !== "undefined" && module.exports) { module.exports = CodeEditor; }
})(typeof window !== "undefined" ? window : globalThis);
