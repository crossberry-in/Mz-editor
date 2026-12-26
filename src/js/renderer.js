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
