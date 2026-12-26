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

/* Mixed-mode regions inside HTML: <style> bodies are CSS, <script> bodies are
   JavaScript (the CM5 htmlmixed/multiplex idea, renderer-only). Regions are
   absolute character ranges into the full text. */
function htmlMixedRegions(text) {
  var regions = [];
  var lower = text.toLowerCase();
  var idx = 0;
  while (idx < text.length) {
    var s = lower.indexOf("<script", idx);
    var c = lower.indexOf("<style", idx);
    var pick = -1, lang = null, tag = null;
    if (s >= 0 && (c < 0 || s < c)) { pick = s; lang = "javascript"; tag = "script"; }
    else if (c >= 0) { pick = c; lang = "css"; tag = "style"; }
    if (pick < 0) break;
    var after = text[pick + 1 + tag.length] || "";
    if (after !== "" && !/[\s>/]/.test(after)) { idx = pick + 1; continue; }
    var tagEnd = text.indexOf(">", pick);
    if (tagEnd < 0) break;
    if (tag === "script") {
      var tagText = text.slice(pick, tagEnd + 1);
      var tm = /type\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tagText);
      if (tm) {
        var typeVal = (tm[1] != null ? tm[1] : tm[2] || "").toLowerCase();
        if (typeVal && typeVal.indexOf("javascript") < 0 && typeVal.indexOf("ecmascript") < 0 && typeVal.indexOf("module") < 0) {
          idx = tagEnd + 1;
          continue;
        }
      }
    }
    var closeAt = lower.indexOf("</" + tag, tagEnd + 1);
    if (closeAt < 0) closeAt = text.length;
    if (closeAt > tagEnd + 1) regions.push({ start: tagEnd + 1, end: closeAt, language: lang });
    idx = closeAt + 2 + tag.length;
  }
  return regions;
}

function htmlRegionAt(text, offset) {
  var regions = htmlMixedRegions(String(text == null ? "" : text));
  for (var i = 0; i < regions.length; i++) {
    if (offset >= regions[i].start && offset <= regions[i].end) return regions[i].language;
  }
  return null;
}

/* Re-tokenize mixed regions with their sub-language tokenizers, splicing the
   results into the host token stream at character boundaries. */
function applyMixedRegions(text, tokens, regions) {
  if (!regions || !regions.length) return tokens;
  var subTokens = regions.map(function (r) {
    var fn = BUILTIN_TOKENIZERS[r.language];
    var list = fn ? fn(text.slice(r.start, r.end)) : [];
    return list.map(function (t) { return { type: t.type, start: t.start + r.start, end: t.end + r.start }; });
  });
  var points = { 0: 1 };
  points[text.length] = 1;
  tokens.forEach(function (t) { points[t.start] = 1; points[t.end] = 1; });
  regions.forEach(function (r) { points[r.start] = 1; points[r.end] = 1; });
  subTokens.forEach(function (list) {
    list.forEach(function (t) { points[t.start] = 1; points[t.end] = 1; });
  });
  var bounds = Object.keys(points).map(Number).sort(function (a, b) { return a - b; });
  var out = [];
  var ti = 0;
  for (var b = 0; b < bounds.length - 1; b++) {
    var a = bounds[b], z = bounds[b + 1];
    if (z <= a) continue;
    var type = null;
    for (var r = 0; r < regions.length; r++) {
      if (a >= regions[r].start && a < regions[r].end) {
        var list = subTokens[r];
        type = "plain";
        for (var k = 0; k < list.length; k++) {
          if (list[k].start <= a && a < list[k].end) { type = list[k].type; break; }
        }
        break;
      }
    }
    if (type === null) {
      while (ti < tokens.length && tokens[ti].end <= a) ti++;
      type = ti < tokens.length && tokens[ti].start <= a && a < tokens[ti].end ? tokens[ti].type : "plain";
    }
    var last = out[out.length - 1];
    if (last && last.type === type && last.end === a) last.end = z;
    else out.push({ type: type, start: a, end: z });
  }
  return out;
}

/* Tokenize with a per-line length cap (CM5 maxHighlightLength idea): lines
   longer than cap render plain instead of paying tokenizer cost. */
function tokenizeWithCap(text, fn, cap) {
  var tokens = [];
  var lines = text.split("\n");
  var starts = [];
  var off = 0;
  for (var i = 0; i < lines.length; i++) { starts.push(off); off += lines[i].length + 1; }
  var runStart = -1, runEnd = -1;
  function flushRun() {
    if (runStart < 0) return;
    var sub = fn(text.slice(runStart, runEnd));
    for (var k = 0; k < sub.length; k++) {
      tokens.push({ type: sub[k].type, start: sub[k].start + runStart, end: sub[k].end + runStart });
    }
    runStart = -1;
    runEnd = -1;
  }
  for (i = 0; i < lines.length; i++) {
    var ls = starts[i], le = ls + lines[i].length;
    if (lines[i].length > cap) {
      flushRun();
      if (le > ls) tokens.push({ type: "plain", start: ls, end: le });
    } else {
      if (runStart < 0) runStart = ls;
      runEnd = i < lines.length - 1 ? le + 1 : le;
    }
  }
  flushRun();
  tokens.sort(function (x, y) { return x.start - y.start; });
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

function tokenize(text, language, customTokenizer, maxHighlightLength) {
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
  if (fn) {
    var cap = parseInt(maxHighlightLength, 10) || 0;
    var tokens = cap > 0 ? tokenizeWithCap(text, fn, cap) : fn(text);
    if (language === "html") tokens = applyMixedRegions(text, tokens, htmlMixedRegions(text));
    return tokens;
  }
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
  var tokens = tokenize(text, language, options.customTokenizer, options.maxHighlightLength);
  var ranges = (options.highlights || []).filter(function (r) {
    return r && r.end > r.start && r.start < text.length && r.end > 0;
  }).map(function (r) {
    return { start: Math.max(0, r.start), end: Math.min(text.length, r.end), className: r.className || "mz-mark" };
  });
  if (options.trailingWhitespace && text) {
    var twOff = 0;
    text.split("\n").forEach(function (ln) {
      var m = /[ \t]+$/.exec(ln);
      if (m) ranges.push({ start: twOff + m.index, end: twOff + ln.length, className: "mz-tw" });
      twOff += ln.length + 1;
    });
  }
  if (!text) return "";
  var bracketMap = options.colorizeBrackets ? bracketDepthMap(text, language) : null;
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
    var bracketClass = bracketMap && bracketMap[a] ? bracketMap[a] : "";
    var sig = tokType + "|" + bracketClass + "|" + classes;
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

/* CM5-style change objects: diff two snapshots into {from,to,text,removed,origin}
   plus character offsets (fromOffset/toOffset). Positions are MZ Pos
   {line, column} (1-based), matching offsetToLineCol. */
function computeChange(oldText, newText, origin) {
  oldText = String(oldText == null ? "" : oldText);
  newText = String(newText == null ? "" : newText);
  var limit = Math.min(oldText.length, newText.length);
  var p = 0;
  while (p < limit && oldText[p] === newText[p]) p++;
  var maxSuf = limit - p;
  var s = 0;
  while (s < maxSuf && oldText[oldText.length - 1 - s] === newText[newText.length - 1 - s]) s++;
  var fromOffset = p;
  var toOffset = oldText.length - s;
  var insEnd = newText.length - s;
  return {
    from: offsetToLineCol(oldText, fromOffset),
    to: offsetToLineCol(oldText, toOffset),
    text: newText.slice(fromOffset, insEnd).split("\n"),
    removed: oldText.slice(fromOffset, toOffset).split("\n"),
    origin: origin || "input",
    fromOffset: fromOffset,
    toOffset: toOffset
  };
}

/* Adjust a [from,to) offset range through a change (marker/bookmark tracking).
   Mirrors adjust_range in src/mozhi/utils.mz. */
function adjustRangeOffsets(fromOff, toOff, changeFrom, changeTo, insLen) {
  var delta = insLen - (changeTo - changeFrom);
  if (toOff <= changeFrom) return [fromOff, toOff];
  if (fromOff >= changeTo) return [fromOff + delta, toOff + delta];
  var newFrom = fromOff > changeFrom ? changeFrom + insLen : fromOff;
  var newTo = toOff < changeTo ? changeFrom + insLen : toOff + delta;
  if (newTo < newFrom) newTo = newFrom;
  return [newFrom, newTo];
}

function changeCharClass(ch) {
  if (!ch) return 0;
  if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") return 0;
  if (isWordChar(ch)) return 1;
  return 2;
}

function wordLeftOffset(text, offset) {
  var i = Math.max(0, Math.min(offset, text.length));
  while (i > 0 && !isWordChar(text[i - 1])) i--;
  while (i > 0 && isWordChar(text[i - 1])) i--;
  return i;
}

function wordRightOffset(text, offset) {
  var i = Math.max(0, Math.min(offset, text.length));
  while (i < text.length && !isWordChar(text[i])) i++;
  while (i < text.length && isWordChar(text[i])) i++;
  return i;
}

function groupLeftOffset(text, offset) {
  var i = Math.max(0, Math.min(offset, text.length));
  if (i === 0) return 0;
  var cls = changeCharClass(text[i - 1]);
  i--;
  while (i > 0 && changeCharClass(text[i - 1]) === cls) i--;
  return i;
}

function groupRightOffset(text, offset) {
  var i = Math.max(0, Math.min(offset, text.length));
  if (i >= text.length) return text.length;
  var cls = changeCharClass(text[i]);
  i++;
  while (i < text.length && changeCharClass(text[i]) === cls) i++;
  return i;
}

/* Stateful search cursor (CM5 getSearchCursor analogue). String queries use
   findMatches; RegExp queries are matched globally without wrapping. */
function createSearchCursor(text, query, options) {
  options = options || {};
  text = String(text == null ? "" : text);
  var matches = [];
  if (query instanceof RegExp) {
    var flags = query.flags.indexOf("g") >= 0 ? query.flags : query.flags + "g";
    var re = new RegExp(query.source, flags.replace("y", ""));
    var m;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex = m.index + 1;
        if (re.lastIndex > text.length) break;
        continue;
      }
      matches.push({ start: m.index, end: m.index + m[0].length });
      if (matches.length > 100000) break;
    }
  } else if (query) {
    matches = findMatches(text, String(query), options);
  }
  var index = -1;
  var startAt = Math.max(0, Math.min(parseInt(options.fromOffset, 10) || 0, text.length));
  while (index + 1 < matches.length && matches[index + 1].start < startAt) index++;
  return {
    findNext: function () {
      if (index + 1 >= matches.length) return false;
      index++;
      return true;
    },
    findPrevious: function () {
      if (index <= 0) return false;
      index--;
      return true;
    },
    current: function () { return index >= 0 && index < matches.length; },
    from: function () { return index >= 0 ? offsetToLineCol(text, matches[index].start) : null; },
    to: function () { return index >= 0 ? offsetToLineCol(text, matches[index].end) : null; },
    offsets: function () { return index >= 0 ? { start: matches[index].start, end: matches[index].end } : null; },
    matchCount: function () { return matches.length; }
  };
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

/* ---------------- autocomplete engine (mirrors src/mozhi/autocomplete.mz) ---------------- */

var HTML_TAGS = ["div","span","p","a","ul","ol","li","table","thead","tbody","tr","td","th","form","input","button","label","select","option","textarea","img","video","audio","source","header","footer","main","section","article","nav","h1","h2","h3","h4","h5","h6","html","head","body","title","meta","link","script","style","svg","path","br","hr","strong","em","small","pre","code","blockquote"];
var HTML_VOID_TAGS = { br:1, hr:1, img:1, input:1, meta:1, link:1, source:1, area:1, base:1, col:1, embed:1, track:1, wbr:1 };
var HTML_GLOBAL_ATTRS = ["class","id","style","title","lang","dir","hidden","tabindex","role","onclick","oninput","onchange"];
var HTML_TAG_ATTRS = {
  a: ["href","target","rel","download"], img: ["src","alt","width","height","loading"],
  input: ["type","name","value","placeholder","checked","required","disabled","min","max","step"],
  form: ["action","method"], button: ["type","disabled","name","value"],
  select: ["name","required","multiple"], option: ["value","selected","disabled"],
  textarea: ["name","rows","cols","placeholder","required"],
  label: ["for"], meta: ["charset","name","content"], link: ["rel","href","type"],
  script: ["src","defer","async","type"], video: ["src","controls","autoplay","loop","muted","poster"],
  audio: ["src","controls","autoplay","loop"], source: ["src","type"],
  td: ["colspan","rowspan"], th: ["scope","colspan","rowspan"], svg: ["viewBox","fill","xmlns"]
};
var CSS_PROPERTIES = ["align-items","background","background-color","border","border-radius","bottom","box-shadow","box-sizing","color","content","cursor","display","flex","flex-direction","flex-wrap","font-family","font-size","font-weight","gap","grid-template-columns","height","justify-content","left","letter-spacing","line-height","list-style","margin","margin-top","margin-bottom","margin-left","margin-right","max-height","max-width","min-height","min-width","opacity","overflow","overflow-x","overflow-y","padding","padding-top","padding-bottom","padding-left","padding-right","position","right","text-align","text-decoration","text-transform","top","transform","transition","vertical-align","visibility","white-space","width","z-index"];
var CSS_VALUES = {
  "position": ["static","relative","absolute","fixed","sticky"],
  "display": ["block","inline","inline-block","flex","inline-flex","grid","none","table","table-cell"],
  "justify-content": ["flex-start","flex-end","center","space-between","space-around","space-evenly","stretch"],
  "align-items": ["stretch","flex-start","flex-end","center","baseline"],
  "text-align": ["left","right","center","justify","start","end"],
  "color": ["black","white","red","green","blue","yellow","orange","purple","pink","gray","grey","transparent","currentColor"],
  "background-color": ["black","white","red","green","blue","yellow","orange","purple","pink","gray","grey","transparent"],
  "overflow": ["visible","hidden","scroll","auto"], "overflow-x": ["visible","hidden","scroll","auto"], "overflow-y": ["visible","hidden","scroll","auto"],
  "box-sizing": ["content-box","border-box"], "white-space": ["normal","nowrap","pre","pre-wrap","pre-line"],
  "font-weight": ["normal","bold","lighter","bolder","100","200","300","400","500","600","700","800","900"],
  "cursor": ["pointer","default","move","text","wait","not-allowed"], "visibility": ["visible","hidden","collapse"],
  "flex-direction": ["row","row-reverse","column","column-reverse"], "flex-wrap": ["nowrap","wrap","wrap-reverse"]
};
var JS_GLOBALS = ["console","document","window","Math","JSON","Object","Array","String","Number","Boolean","Promise","Error","Date","RegExp","Map","Set","Symbol","parseInt","parseFloat","isNaN","encodeURIComponent","decodeURIComponent","setTimeout","setInterval","clearTimeout","clearInterval","alert","fetch","localStorage","navigator","location","history"];
var JS_MEMBERS = {
  console: ["log","warn","error","info","table","dir"], document: ["getElementById","querySelector","querySelectorAll","createElement","body","head","title","addEventListener","cookie"],
  window: ["addEventListener","innerWidth","innerHeight","location","navigator","localStorage","scrollTo","alert"],
  Math: ["floor","ceil","round","random","max","min","PI","E","abs","pow","sqrt","sin","cos"],
  JSON: ["parse","stringify"], Promise: ["resolve","reject","all","race"],
  Object: ["keys","values","entries","assign","freeze"], Array: ["isArray","from","of"]
};
var JS_GENERIC_MEMBERS = ["length","push","pop","slice","map","filter","forEach","reduce","find","includes","indexOf","join","split","trim","toUpperCase","toLowerCase","addEventListener","getAttribute","setAttribute","appendChild","remove","focus","click","then","catch","finally"];
var MZ_BUILTINS = ["echo","print","input","len","typeof","int","float","string","sqrt","abs","floor","ceil","read_file","write_file","file_exists","list_dir","run","run_mz"];
var MZ_METHODS = ["length","upper","lower","trim","reverse","contains","starts_with","ends_with","replace","split","len","push","pop","keys","values","has","set","delete"];
var JSON_COMMON_KEYS = ["name","version","description","license","author","main","type","private","dependencies","scripts","language","theme","value","id","title","text","items","data","result","count","total","enabled","createdAt","updatedAt"];

function completionItem(label, kind, insertText, detail) {
  return { label: label, kind: kind, insertText: insertText == null ? label : insertText, detail: detail || "" };
}

function scanBackWords(text, offset, allowDash) {
  var start = offset;
  while (start > 0) {
    var c = text[start - 1];
    if (/[A-Za-z0-9_$]/.test(c) || (allowDash && c === "-")) start--;
    else break;
  }
  return { prefix: text.slice(start, offset), start: start };
}

function htmlTagToClose(text, offset) {
  var lt = text.lastIndexOf("<", offset - 1);
  if (lt < 0) return null;
  var segment = text.slice(lt, offset);
  if (segment.indexOf(">") >= 0 || segment.indexOf("</") === 0) return null;
  var m = /^<([A-Za-z][A-Za-z0-9-]*)/.exec(segment);
  if (!m) return null;
  if (/\/\s*$/.test(segment)) return null;
  var name = m[1].toLowerCase();
  return HTML_VOID_TAGS[name] ? null : name;
}

function getCompletionContext(text, offset, language) {
  offset = Math.max(0, Math.min(offset, text.length));
  /* Mixed-mode HTML: inside <script>/<style> regions, complete as JS/CSS. */
  if (language === "html") {
    var regionLang = htmlRegionAt(text, offset);
    if (regionLang && regionLang !== language) return getCompletionContext(text, offset, regionLang);
  }
  var word = scanBackWords(text, offset, language === "css" || language === "html");
  if (language === "html") {
    var lt = text.lastIndexOf("<", Math.max(0, offset - 1));
    if (lt >= 0) {
      var segment = text.slice(lt, offset);
      if (segment.indexOf(">") < 0) {
        var rest = segment.slice(1);
        if (rest.indexOf('"') < 0 && rest.indexOf("'") < 0) {
          if (rest.charAt(0) === "/") {
            return { kind: "tag", subtype: "close", prefix: word.prefix, start: word.start };
          }
          var tm = /^([A-Za-z][A-Za-z0-9-]*)/.exec(rest);
          if (!tm || !/\s/.test(rest.slice(tm ? tm[1].length : 0))) {
            return { kind: "tag", subtype: "open", prefix: word.prefix, start: word.start, tagName: tm ? tm[1].toLowerCase() : "" };
          }
          return { kind: "attribute", prefix: word.prefix, start: word.start, tagName: tm[1].toLowerCase() };
        }
      }
    }
    return { kind: "word", prefix: word.prefix, start: word.start };
  }
  if (language === "css") {
    var depth = 0, delim = -1, i = 0;
    while (i < offset) {
      var c = text[i];
      if (c === '"' || c === "'") { i = scanString(text, i); continue; }
      if (c === "/" && text[i + 1] === "*") { var e = text.indexOf("*/", i + 2); i = e < 0 ? offset : Math.min(e + 2, offset); continue; }
      if (c === "{") { depth++; delim = i; }
      else if (c === "}") { depth--; delim = i; }
      else if (c === ";") { delim = i; }
      i++;
    }
    if (depth <= 0) return { kind: "css-selector", prefix: word.prefix, start: word.start };
    var seg = text.slice(delim + 1, offset);
    var colon = seg.indexOf(":");
    if (colon >= 0) {
      return { kind: "css-value", property: seg.slice(0, colon).trim().toLowerCase(), prefix: word.prefix, start: word.start };
    }
    return { kind: "css-property", prefix: word.prefix, start: word.start };
  }
  if (language === "json") {
    var j = 0;
    while (j < offset) {
      if (text[j] === '"') {
        var end = scanString(text, j);
        if (offset > j && offset <= end) {
          var q = j + 1, closedAt = -1;
          while (q < text.length && text[q] !== "\n") {
            if (text[q] === "\\") { q += 2; continue; }
            if (text[q] === '"') { closedAt = q; break; }
            q++;
          }
          var isKey;
          if (closedAt >= 0) {
            var k = closedAt + 1;
            while (k < text.length && isSpace(text[k])) k++;
            isKey = text[k] === ":";
          } else {
            /* Still typing the string: the previous non-space char decides —
               after { or , it is a key, after : it is a value. */
            var p = j - 1;
            while (p >= 0 && isSpace(text[p])) p--;
            isKey = text[p] === "{" || text[p] === ",";
          }
          return { kind: isKey ? "json-key" : "json-value", prefix: text.slice(j + 1, offset), start: j + 1 };
        }
        j = end; continue;
      }
      j++;
    }
    return { kind: "word", prefix: word.prefix, start: word.start };
  }
  /* member access: obj.prefix */
  if ((language === "javascript" || language === "mozhi") && word.start > 0 && text[word.start - 1] === ".") {
    var objScan = scanBackWords(text.slice(0, word.start - 1), word.start - 1, false);
    return { kind: "member", prefix: word.prefix, start: word.start, objectName: objScan.prefix };
  }
  return { kind: "word", prefix: word.prefix, start: word.start };
}

function documentWordSuggestions(text, exclude) {
  var counts = {}, order = [];
  var re = /[A-Za-z][A-Za-z0-9_-]{1,}/g, m;
  while ((m = re.exec(text)) !== null) {
    var w = m[0];
    if (w === exclude) continue;
    if (!counts[w]) { counts[w] = 0; order.push(w); }
    counts[w]++;
  }
  return order.sort(function (a, b) {
    return counts[b] - counts[a] || order.indexOf(a) - order.indexOf(b);
  });
}

var LANGUAGE_SNIPPETS = {
  html: [
    completionItem("div", "snippet", "div>\n\t$0\n</div>", "element"),
    completionItem("ul", "snippet", "ul>\n\t<li>$0</li>\n</ul>", "list"),
    completionItem("a", "snippet", "a href=\"#\">$0</a>", "link"),
    completionItem("img", "snippet", "img src=\"\" alt=\"\">$0", "image"),
    completionItem("input", "snippet", "input type=\"text\" placeholder=\"\">$0", "input"),
    completionItem("form", "snippet", "form>\n\t$0\n</form>", "form"),
    completionItem("button", "snippet", "button type=\"button\">$0</button>", "button"),
    completionItem("section", "snippet", "section>\n\t$0\n</section>", "section"),
    completionItem("table", "snippet", "table>\n\t$0\n</table>", "table"),
    completionItem("!doctype", "snippet", "<!doctype html>\n<html lang=\"en\">\n<head>\n\t<meta charset=\"utf-8\">\n\t<title>$0</title>\n</head>\n<body>\n\t\n</body>\n</html>", "page skeleton")
  ],
  css: [
    completionItem("flex-center", "snippet", "display: flex;\njustify-content: center;\nalign-items: center;$0", "center with flex"),
    completionItem("media", "snippet", "@media (max-width: 640px) {\n\t$0\n}", "@media query"),
    completionItem("card", "snippet", "border: 1px solid #${1:ddd};\nborder-radius: ${2:8px};\npadding: $0;", "card styles")
  ],
  javascript: [
    completionItem("fn", "snippet", "function ${1:name}(${2:args}) {\n\t$0\n}", "function"),
    completionItem("arrow", "snippet", "const ${1:name} = (${2:args}) => {\n\t$0\n};", "arrow function"),
    completionItem("for", "snippet", "for (let i = 0; i < ${1:length}; i++) {\n\t$0\n}", "for loop"),
    completionItem("forof", "snippet", "for (const ${1:item} of ${2:items}) {\n\t$0\n}", "for…of"),
    completionItem("if", "snippet", "if (${1:condition}) {\n\t$0\n}", "if"),
    completionItem("clg", "snippet", "console.log(${1:value});$0", "console.log"),
    completionItem("domid", "snippet", "document.getElementById(\"${1:id}\")$0", "getElementById"),
    completionItem("addevent", "snippet", "addEventListener(\"${1:click}\", (${2:event}) => {\n\t$0\n});", "event listener")
  ],
  mozhi: [
    completionItem("fn", "snippet", "fn ${1:name}(${2:args}) {\n\t$0\n}", "function"),
    completionItem("if", "snippet", "if ${1:condition} {\n\t$0\n}", "if"),
    completionItem("forin", "snippet", "for ${1:item} in ${2:items} {\n\t$0\n}", "for-in"),
    completionItem("echo", "snippet", "echo(${1:message})$0", "echo"),
    completionItem("let", "snippet", "let ${1:name} = ${2:value}$0", "let declaration")
  ],
  json: [
    completionItem("obj", "snippet", "{\n\t\"${1:key}\": ${2:value}$0\n}", "object"),
    completionItem("arr", "snippet", "[\n\t$0\n]", "array")
  ],
  plaintext: []
};

function getCompletions(text, offset, language, options) {
  options = options || {};
  var limit = options.limit || 12;
  /* Mixed-mode HTML: complete inside <script>/<style> as JS/CSS. */
  if (language === "html") {
    var regionLanguage = htmlRegionAt(text, offset);
    if (regionLanguage && regionLanguage !== language) {
      return getCompletions(text, offset, regionLanguage, options);
    }
  }
  var ctx = getCompletionContext(text, offset, language);
  var prefix = ctx.prefix || "";
  var items = [];
  var seen = {};
  function add(item) {
    var key = item.kind + ":" + item.label;
    if (seen[key]) return;
    seen[key] = 1;
    items.push(item);
  }
  function addWords(words, kind, detail) {
    (words || []).forEach(function (w) { add(completionItem(w, kind, w, detail)); });
  }
  function addSnippets(lang) {
    (LANGUAGE_SNIPPETS[lang] || []).forEach(function (s) {
      add({ label: s.label, kind: "snippet", insertText: s.insertText, detail: s.detail });
    });
  }

  if (ctx.kind === "tag") {
    addWords(HTML_TAGS, "tag", "HTML element");
    if (ctx.subtype === "open") addSnippets("html");
  } else if (ctx.kind === "attribute") {
    addWords(HTML_GLOBAL_ATTRS, "attribute", "global attribute");
    addWords(HTML_TAG_ATTRS[ctx.tagName] || [], "attribute", "<" + (ctx.tagName || "") + "> attribute");
  } else if (ctx.kind === "css-property") {
    addWords(CSS_PROPERTIES, "property", "CSS property");
    addSnippets("css");
  } else if (ctx.kind === "css-value") {
    addWords(CSS_VALUES[ctx.property] || [], "value", ctx.property + " value");
    if (!CSS_VALUES[ctx.property]) addWords(["auto","none","inherit","initial","unset"], "value", "CSS value");
  } else if (ctx.kind === "css-selector") {
    addWords([":root",":hover",":focus",":first-child",":last-child",":nth-child()",":not()",":before",":after","@media","@keyframes"], "selector", "selector");
    addSnippets("css");
  } else if (ctx.kind === "json-key") {
    addWords(JSON_COMMON_KEYS, "property", "JSON key");
    addSnippets("json");
  } else if (ctx.kind === "json-value") {
    addWords(["true","false","null"], "keyword", "JSON literal");
  } else if (ctx.kind === "member") {
    if (language === "mozhi") addWords(MZ_METHODS, "method", "method");
    else {
      addWords(JS_MEMBERS[ctx.objectName] || [], "method", ctx.objectName ? ctx.objectName + "()" : "method");
      addWords(JS_GENERIC_MEMBERS, "method", "method");
    }
  } else {
    /* word context */
    if (language === "javascript") {
      addWords(Object.keys(JS_KEYWORDS), "keyword", "keyword");
      addWords(JS_GLOBALS, "variable", "global");
      addSnippets("javascript");
    } else if (language === "mozhi") {
      addWords(Object.keys(MZ_KEYWORDS), "keyword", "keyword");
      addWords(MZ_BUILTINS, "function", "built-in");
      addSnippets("mozhi");
    } else if (language === "json") {
      addWords(JSON_COMMON_KEYS, "property", "JSON key");
      addWords(["true","false","null"], "keyword", "JSON literal");
      addSnippets("json");
    } else if (language === "html") {
      addWords(HTML_TAGS, "tag", "HTML element");
      addSnippets("html");
    } else if (language === "css") {
      addWords(CSS_PROPERTIES, "property", "CSS property");
      addSnippets("css");
    }
    /* document words (crucial for txt/plaintext, useful everywhere) */
    documentWordSuggestions(text, prefix).slice(0, 24).forEach(function (w) {
      add(completionItem(w, "word", w, "in document"));
    });
  }

  var fold = prefix.toLowerCase();
  function startsWithFold(s) { return fold === "" || s.toLowerCase().indexOf(fold) === 0; }
  function containsFold(s) { return fold !== "" && s.toLowerCase().indexOf(fold) >= 0; }
  var matched = items.filter(function (it) { return startsWithFold(it.label); });
  if (matched.length < 3 && fold) {
    items.forEach(function (it) {
      if (matched.indexOf(it) < 0 && containsFold(it.label)) matched.push(it);
    });
  }
  return { context: ctx, items: matched.slice(0, limit) };
}

/* Expand $1 / ${1:default} / $0 tab-stops into text + stop ranges. */
function expandSnippet(snippet) {
  var stops = [], out = "", last = 0;
  var re = /\$\{(\d+):([^}]*)\}|\$(\d+)/g, m;
  while ((m = re.exec(snippet)) !== null) {
    out += snippet.slice(last, m.index);
    var isPlaceholder = m[1] !== undefined;
    var index = isPlaceholder ? parseInt(m[1], 10) : parseInt(m[3], 10);
    var replacement = isPlaceholder ? m[2] : "";
    stops.push({ index: index, start: out.length, end: out.length + replacement.length });
    out += replacement;
    last = re.lastIndex;
  }
  out += snippet.slice(last);
  stops.sort(function (a, b) {
    var ka = a.index === 0 ? 1e9 : a.index, kb = b.index === 0 ? 1e9 : b.index;
    return ka - kb;
  });
  return { text: out, stops: stops };
}

/* ---------------- line operations & formatting ---------------- */

function touchedLineRange(text, start, end) {
  var s = offsetToLineCol(text, start);
  var e = offsetToLineCol(text, end);
  var first = s.line - 1;
  var last = e.line - 1;
  if (end > start && e.column === 1) last -= 1;
  if (last < first) last = first;
  return { first: first, last: last, startColumn: s.column, endColumn: e.column };
}

function duplicateLines(text, start, end) {
  var lines = text.split("\n");
  var range = touchedLineRange(text, start, end);
  var block = lines.slice(range.first, range.last + 1);
  lines.splice.apply(lines, [range.last + 1, 0].concat(block));
  return { text: lines.join("\n"), start: start, end: end };
}

function deleteLines(text, start, end) {
  var lines = text.split("\n");
  var range = touchedLineRange(text, start, end);
  lines.splice(range.first, range.last - range.first + 1);
  var newText = lines.join("\n");
  var cursor = Math.min(lineColToOffset(text, range.first + 1, 1), newText.length);
  return { text: newText, start: cursor, end: cursor };
}

function moveLines(text, start, end, direction) {
  var lines = text.split("\n");
  var range = touchedLineRange(text, start, end);
  var dir = direction < 0 ? -1 : 1;
  if (dir < 0 && range.first === 0) return { text: text, start: start, end: end };
  if (dir > 0 && range.last >= lines.length - 1) return { text: text, start: start, end: end };
  var block = lines.splice(range.first, range.last - range.first + 1);
  if (dir < 0) lines.splice.apply(lines, [range.first - 1, 0].concat(block));
  else lines.splice.apply(lines, [range.first + 1, 0].concat(block));
  var newText = lines.join("\n");
  var newStart = lineColToOffset(newText, range.first + dir + 1, range.startColumn);
  var newEnd = lineColToOffset(newText, range.last + dir + 1, range.endColumn);
  return { text: newText, start: newStart, end: newEnd };
}

function transformSelectionCase(text, start, end, upper) {
  var slice = text.slice(start, end);
  var changed = upper ? slice.toUpperCase() : slice.toLowerCase();
  return {
    text: text.slice(0, start) + changed + text.slice(end),
    start: start, end: start + changed.length
  };
}

function formatDocument(text, tabSize, language) {
  var unit = indentUnit(tabSize, "");
  var lines = text.split("\n");
  var out = [];
  if (language === "html") {
    var depth = 0;
    lines.forEach(function (line) {
      var trimmed = line.trim();
      if (!trimmed) { out.push(""); return; }
      var startsClose = /^<\//.test(trimmed);
      var useDepth = Math.max(0, depth - (startsClose ? 1 : 0));
      var indent = "";
      for (var i = 0; i < useDepth; i++) indent += unit;
      out.push(indent + trimmed);
      var tags = trimmed.match(/<[^>]*>/g) || [];
      tags.forEach(function (tag) {
        if (/^<!/.test(tag) || /^<\?/.test(tag)) return;
        var m = /^<\s*(\/?)\s*([A-Za-z][A-Za-z0-9-]*)/.exec(tag);
        if (!m) return;
        var name = m[2].toLowerCase();
        if (m[1] === "/") depth = Math.max(0, depth - 1);
        else if (!HTML_VOID_TAGS[name] && !/\/>$/.test(tag)) depth++;
      });
    });
    return out.join("\n");
  }
  var tokens = tokenize(text, language, null);
  var deltaByLine = {};
  tokens.forEach(function (tok) {
    if (tok.type !== "punctuation" && tok.type !== "operator") return;
    var slice = text.slice(tok.start, tok.end);
    var line = offsetToLineCol(text, tok.start).line - 1;
    var delta = 0;
    for (var i = 0; i < slice.length; i++) {
      var ch = slice[i];
      if (ch === "{" || ch === "(" || ch === "[") delta++;
      else if (ch === "}" || ch === ")" || ch === "]") delta--;
    }
    if (delta) deltaByLine[line] = (deltaByLine[line] || 0) + delta;
  });
  var depth2 = 0;
  lines.forEach(function (line, idx) {
    var trimmed = line.trim();
    if (!trimmed) { out.push(""); return; }
    var first = trimmed[0];
    var useDepth = depth2;
    if (first === "}" || first === ")" || first === "]") useDepth = Math.max(0, depth2 - 1);
    var indent = "";
    for (var i = 0; i < useDepth; i++) indent += unit;
    out.push(indent + trimmed);
    depth2 = Math.max(0, depth2 + (deltaByLine[idx] || 0));
  });
  return out.join("\n");
}

/* Bracket depth colors: map char offset -> depth class (0..5). */
function bracketDepthMap(text, language) {
  var tokens = tokenize(text, language, null);
  var map = {}, stack = [];
  tokens.forEach(function (tok) {
    if (tok.type !== "punctuation" && tok.type !== "operator") return;
    for (var pos = tok.start; pos < tok.end; pos++) {
      var ch = text[pos];
      if (BRACKET_PAIRS[ch]) {
        var depth = stack.length % 6;
        map[pos] = "mz-bracket-color-" + depth;
        stack.push(ch);
      } else if (BRACKET_CLOSE_FOR[ch] && ch !== "<" && ch !== ">") {
        if (stack.length && BRACKET_PAIRS[stack[stack.length - 1]] === ch) {
          map[pos] = "mz-bracket-color-" + ((stack.length - 1) % 6);
          stack.pop();
        } else {
          map[pos] = "mz-bracket-color-0";
        }
      }
    }
  });
  return map;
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
  height: null,
  autocomplete: true,        /* IntelliSense-style completion popup (Ctrl+Space) */
  autoCloseBrackets: true,   /* auto-close brackets/quotes/HTML tags */
  bracketColorization: true, /* rainbow bracket depth colors in the overlay */
  minimap: false,            /* code minimap strip (toggle anytime via setMinimap) */
  commandPalette: true,      /* Ctrl+Shift+P command palette */
  placeholder: null,          /* text shown while the editor is empty */
  rulers: null,               /* array of column positions for vertical guides, e.g. [80] */
  trailingWhitespace: false,  /* highlight trailing whitespace */
  extraKeys: null,            /* { "Ctrl-Alt-R": fn(editor) | "commandName" } */
  maxHighlightLength: 0,      /* >0: lines longer than this render unhighlighted */
  lintDelay: 400              /* ms debounce before registered linters run */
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
  o.lintDelay = Math.max(0, parseInt(o.lintDelay, 10) || 0);
  o.maxHighlightLength = Math.max(0, parseInt(o.maxHighlightLength, 10) || 0);
  if (o.rulers != null) {
    if (!Array.isArray(o.rulers)) o.rulers = null;
    else o.rulers = o.rulers.map(function (r) { return Math.max(0, parseInt(r, 10) || 0); });
  }
  if (o.extraKeys != null && typeof o.extraKeys !== "object") o.extraKeys = null;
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
  this._search = { query: "", replace: "", caseSensitive: false, matches: [], current: -1, open: false, mode: "find" };
  this._ac = { open: false, items: [], index: 0, context: null };
  this._snippetStops = null;
  this._snippetIndex = 0;
  this._palette = { open: false, commands: [], filtered: [], index: 0 };
  this._customCommands = [];
  this._charWidthCache = 0;
  /* change pipeline / CM5-parity state */
  this._lastValue = "";
  this._pendingChanges = [];
  this._opDepth = 0;
  this._inBeforeChange = 0;
  this._flushQueued = false;
  this._markers = [];
  this._markerSeq = 0;
  this._gutterMarks = {};
  this._lintGutter = {};
  this._linters = [];
  this._lintTimer = 0;
  this._overwrite = false;
  this._keyBindings = {};
  this._cleanSnapshot = "";
  this._rulersBuiltFor = 0;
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

  /* marker layer (text markers, lint squiggles, bookmarks) — scroll-synced
     with the code transform in _syncScroll */
  var markersInner = document.createElement("div");
  markersInner.className = "mz-markers-inner";
  var markersEl = document.createElement("div");
  markersEl.className = "mz-markers";
  markersEl.appendChild(markersInner);
  scroll.appendChild(markersEl);
  this._markersEl = markersEl;
  this._markersInner = markersInner;

  /* vertical ruler guides */
  var rulersEl = document.createElement("div");
  rulersEl.className = "mz-rulers";
  scroll.appendChild(rulersEl);
  this._rulersEl = rulersEl;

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

  /* placeholder shown while empty */
  var placeholderEl = document.createElement("div");
  placeholderEl.className = "mz-placeholder";
  placeholderEl.hidden = true;
  if (this.options.placeholder) placeholderEl.textContent = String(this.options.placeholder);
  scroll.appendChild(placeholderEl);
  this._placeholderEl = placeholderEl;

  /* autocomplete popup (wired in events.js) */
  var acPopup = document.createElement("div");
  acPopup.className = "mz-autocomplete";
  acPopup.hidden = true;
  scroll.appendChild(acPopup);
  this._acPopup = acPopup;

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

  /* minimap strip (always built; visibility via data-minimap) */
  wrapper.setAttribute("data-minimap", this.options.minimap ? "true" : "false");
  var minimap = document.createElement("div");
  minimap.className = "mz-minimap";
  minimap.setAttribute("aria-hidden", "true");
  var minimapCanvas = document.createElement("canvas");
  minimapCanvas.className = "mz-minimap-canvas";
  var minimapViewport = document.createElement("div");
  minimapViewport.className = "mz-minimap-viewport";
  minimap.appendChild(minimapCanvas);
  minimap.appendChild(minimapViewport);
  body.appendChild(minimap);
  this._minimap = minimap;
  this._minimapCanvas = minimapCanvas;
  this._minimapViewport = minimapViewport;

  /* command palette overlay (built here, wired in events.js) */
  var palette = document.createElement("div");
  palette.className = "mz-palette";
  palette.hidden = true;
  wrapper.appendChild(palette);
  this._paletteEl = palette;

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
  this._lastValue = initialValue;
  this._cleanSnapshot = initialValue;
  this._loadKeyBindings(this.options.extraKeys);

  this._buildToolbarButtons();
  this._buildSearchbar();
  this._buildAutocomplete();
  this._buildPalette();
  this._buildMinimap();
  this._bindEvents();
  if (typeof ResizeObserver !== "undefined") {
    this._resizeObserver = new ResizeObserver(function () {
      this._lineHeightPxCache = 0;
      this._charWidthCache = 0;
      this._rulersBuiltFor = 0;
      this._positionActiveLine();
      this._syncScroll();
      this._renderMinimap();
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
  value = value == null ? "" : String(value);
  if (value !== this.textarea.value) {
    this.textarea.value = value;
    /* Fires beforeChange/change/changes through the pipeline (origin "setValue");
       a cancelled setValue keeps the old content. */
    if (!this._reconcileValueChange("setValue")) return this;
  }
  this._search.matches = [];
  this._cleanSnapshot = this.textarea.value;
  this.refresh();
  this._flushChanges();
  return this;
};

MzEditor.prototype.getLanguage = function () { return this.language; };

MzEditor.prototype.setLanguage = function (language) {
  this.language = String(language || "plaintext");
  this.element.setAttribute("data-language", this.language);
  this._updateStats();
  this.refresh();
  this._emit("optionChange", { option: "language", value: this.language });
  return this;
};

MzEditor.prototype.getTheme = function () { return this.theme; };

MzEditor.prototype.setTheme = function (theme) {
  this.theme = String(theme || "dark");
  this.element.setAttribute("data-theme", this.theme);
  this._renderMinimap();
  this._emit("optionChange", { option: "theme", value: this.theme });
  return this;
};

MzEditor.prototype.setMinimap = function (enabled) {
  this.options.minimap = !!enabled;
  this.element.setAttribute("data-minimap", enabled ? "true" : "false");
  if (enabled) this._renderMinimap();
  this._emit("optionChange", { option: "minimap", value: this.options.minimap });
  return this;
};

MzEditor.prototype.isMinimapEnabled = function () { return !!this.options.minimap; };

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
  this._emit("optionChange", { option: "readOnly", value: this.options.readOnly });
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

/* Listeners are called as fn(payload, arg2, editor). arg2 carries the
   CM5-style change object for "change" and the editor for all other events. */
MzEditor.prototype._emit = function (event, payload, arg2) {
  var list = this._listeners[event];
  if (!list) return;
  var self = this;
  list.slice().forEach(function (fn) {
    try { fn(payload, arg2, self); } catch (err) { /* listener errors must not break the editor */ }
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
  if (this._lintTimer) clearTimeout(this._lintTimer);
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
    customTokenizer: this._customTokenizer(),
    colorizeBrackets: !!this.options.bracketColorization,
    trailingWhitespace: !!this.options.trailingWhitespace,
    maxHighlightLength: this.options.maxHighlightLength
  });
  this._code.innerHTML = html + "\n";
  this._renderMarkers();
  this._positionRulers();
  this._updatePlaceholder();
  this._syncScroll();
  this._renderMinimap();
};

MzEditor.prototype._renderGutter = function () {
  if (!this._gutterInner) return;
  var count = this.textarea.value.split("\n").length;
  if (count !== this._gutterLineCount) {
    var html = "";
    for (var i = 1; i <= count; i++) html += '<div class="mz-gutter-line"><span class="mz-gutter-marker"></span>' + i + "</div>";
    this._gutterInner.innerHTML = html;
    this._gutterLineCount = count;
  }
  var line = this.getCursorPosition().line;
  var children = this._gutterInner.children;
  for (var j = 0; j < children.length; j++) {
    children[j].classList.toggle("current", j === line - 1);
  }
  this._applyGutterMarks();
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
  if (this._markersInner) this._markersInner.style.transform = "translate(" + (-ta.scrollLeft) + "px," + (-ta.scrollTop) + "px)";
  if (this._rulersEl) this._rulersEl.style.transform = "translateX(" + (-ta.scrollLeft) + "px)";
  if (this._gutterInner) this._gutterInner.style.transform = "translateY(" + (-ta.scrollTop) + "px)";
  this._positionActiveLine();
  if (typeof this._positionAutocomplete === "function") this._positionAutocomplete();
  if (typeof this._positionMinimapViewport === "function") this._positionMinimapViewport();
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

/* ---------------- change pipeline (CM5 parity) ----------------
   Every edit — typing, paste, programmatic replaceRange/setValue, internal
   operations — is reconciled into CM5-style change objects:
   {from, to, text[], removed[], origin, fromOffset, toOffset}, where
   from/to are MZ Pos {line, column} (1-based). Pipeline:
     diff snapshot -> "beforeChange" (handlers may set .cancel = true or
     rewrite .text) -> apply/cancel -> track markers -> "change"
     (value, changeObj, editor) -> batched "changes" ([changeObj...]).
   Cancelling a typed edit restores the removed slice with one extra
   setRangeText step (one extra undo entry in browsers). */

MzEditor.prototype._setRangeTextRaw = function (start, end, text, selStart, selEnd) {
  var ta = this.textarea;
  if (typeof ta.setRangeText === "function") {
    ta.setRangeText(text, start, end, "end");
  } else {
    ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
  }
  if (selStart != null) {
    ta.selectionStart = selStart;
    ta.selectionEnd = selEnd == null ? selStart : selEnd;
  }
};

MzEditor.prototype._fireBeforeChange = function (changeObj) {
  if (this._inBeforeChange > 0) return changeObj;
  if (!this._listeners.beforeChange || !this._listeners.beforeChange.length) return changeObj;
  this._inBeforeChange++;
  try { this._emit("beforeChange", changeObj, this); } finally { this._inBeforeChange--; }
  return changeObj;
};

MzEditor.prototype._originFromInputType = function (inputType) {
  var t = String(inputType || "");
  if (t.indexOf("historyUndo") === 0) return "undo";
  if (t.indexOf("historyRedo") === 0) return "redo";
  if (t === "insertFromPaste") return "paste";
  if (t === "insertFromDrop") return "drop";
  if (t.indexOf("delete") === 0) return "delete";
  return "input";
};

MzEditor.prototype._adjustMarkersForChange = function (changeObj, oldText) {
  if (!this._markers.length) return;
  var insLen = changeObj.text.join("\n").length;
  for (var i = 0; i < this._markers.length; i++) {
    var m = this._markers[i];
    var f = lineColToOffset(oldText, m.from.line, m.from.column);
    var t = lineColToOffset(oldText, m.to.line, m.to.column);
    var adj = adjustRangeOffsets(f, t, changeObj.fromOffset, changeObj.toOffset, insLen);
    var nf = offsetToLineCol(this.textarea.value, adj[0]);
    var nt = offsetToLineCol(this.textarea.value, adj[1]);
    m.from = { line: nf.line, column: nf.column };
    m.to = { line: nt.line, column: nt.column };
  }
};

MzEditor.prototype._reconcileValueChange = function (origin) {
  var ta = this.textarea;
  var newValue = ta.value;
  var oldText = this._lastValue;
  if (newValue === oldText) return true;
  var changeObj = computeChange(oldText, newValue, origin || "input");
  changeObj = this._fireBeforeChange(changeObj);
  var fromOff = changeObj.fromOffset, toOff = changeObj.toOffset;
  var insEnd = newValue.length - (oldText.length - toOff);
  var typedIns = newValue.slice(fromOff, insEnd);
  var finalText = changeObj.text.join("\n");
  if (changeObj.cancel) {
    var removedText = changeObj.removed.join("\n");
    this._setRangeTextRaw(fromOff, insEnd, removedText, fromOff + removedText.length, fromOff + removedText.length);
    this._lastValue = ta.value;
    return false;
  }
  if (finalText !== typedIns) {
    this._setRangeTextRaw(fromOff, insEnd, finalText);
    if (ta.selectionStart === insEnd || ta.selectionEnd === insEnd) {
      ta.selectionStart = ta.selectionEnd = fromOff + finalText.length;
    }
    changeObj.text = finalText.split("\n");
  }
  this._adjustMarkersForChange(changeObj, oldText);
  this._lastValue = ta.value;
  this._pendingChanges.push(changeObj);
  this._emit("change", ta.value, changeObj);
  this._scheduleLint();
  if (this._opDepth === 0 && !this._flushQueued) {
    this._flushQueued = true;
    var self = this;
    if (typeof queueMicrotask === "function") {
      queueMicrotask(function () { self._flushQueued = false; self._flushChanges(); });
    } else {
      this._flushQueued = false;
    }
  }
  return true;
};

MzEditor.prototype._flushChanges = function () {
  this._flushQueued = false;
  if (this._opDepth > 0) return;
  if (!this._pendingChanges.length) return;
  var batch = this._pendingChanges;
  this._pendingChanges = [];
  this._emit("changes", batch, this);
};

/* Apply a programmatic range edit through the pipeline. Returns false when a
   beforeChange handler cancelled the edit. */
MzEditor.prototype._applyEdit = function (start, end, text, selStart, selEnd, origin) {
  var ta = this.textarea;
  this._setRangeTextRaw(start, end, text);
  var caret = selStart == null ? start + text.length : selStart;
  ta.selectionStart = caret;
  ta.selectionEnd = selEnd == null ? caret : selEnd;
  return this._reconcileValueChange(origin || "api");
};

/* Replace a range while preserving the native undo stack where supported. */
MzEditor.prototype._replaceRange = function (start, end, text, selStart, selEnd) {
  return this._applyEdit(start, end, text, selStart, selEnd, "api");
};

MzEditor.prototype._posToOffset = function (pos, text) {
  if (!pos) return 0;
  var col = pos.column != null ? pos.column : (pos.ch != null ? pos.ch + 1 : 1);
  return lineColToOffset(text, pos.line || 1, col);
};

/* Batch several edits: "change" events fire per edit, but the batched
   "changes" event and final render happen once when fn returns. */
MzEditor.prototype.operation = function (fn) {
  if (typeof fn !== "function") throw new TypeError("MzEditor.operation: fn must be a function");
  this._opDepth++;
  try {
    return fn(this);
  } finally {
    this._opDepth--;
    if (this._opDepth === 0) {
      this.refresh();
      this._flushChanges();
    }
  }
};

/* CM5-style replaceRange: replace text between two MZ Pos {line, column}
   (1-based; {line, ch} with 0-based ch is also accepted). Origin defaults
   to "api". No-op when read-only or cancelled via beforeChange. */
MzEditor.prototype.replaceRange = function (text, from, to, origin) {
  if (this.options.readOnly) return this;
  var value = this.textarea.value;
  var f = this._posToOffset(from, value);
  var t = to ? this._posToOffset(to, value) : f;
  if (t < f) { var tmp = f; f = t; t = tmp; }
  if (this._applyEdit(f, t, String(text == null ? "" : text), null, null, origin || "api")) {
    this._afterEdit();
  } else {
    this.refresh();
  }
  return this;
};

MzEditor.prototype._removeMarker = function (id) {
  this._markers = this._markers.filter(function (m) { return m.id !== id; });
  this._renderMarkers();
};

/* Mark a range with a CSS class (rendered in the overlay marker layer).
   The marker tracks edits. Returns a handle {find(), clear()}. */
MzEditor.prototype.markText = function (from, to, options) {
  options = options || {};
  var text = this.textarea.value;
  var f = this._posToOffset(from, text);
  var t = this._posToOffset(to, text);
  if (t < f) { var tmp = f; f = t; t = tmp; }
  var self = this;
  var marker = {
    id: ++this._markerSeq, kind: "range",
    from: offsetToLineCol(text, f), to: offsetToLineCol(text, t),
    className: String(options.className || "mz-mark-custom")
  };
  this._markers.push(marker);
  this._renderMarkers();
  return {
    find: function () {
      return {
        from: { line: marker.from.line, column: marker.from.column },
        to: { line: marker.to.line, column: marker.to.column }
      };
    },
    clear: function () { self._removeMarker(marker.id); }
  };
};

/* Set an invisible (or optionally className-styled) bookmark that tracks
   edits. Returns {find() -> Pos, clear()}. */
MzEditor.prototype.setBookmark = function (pos, options) {
  options = options || {};
  var text = this.textarea.value;
  var off = this._posToOffset(pos, text);
  var self = this;
  var marker = {
    id: ++this._markerSeq, kind: "bookmark",
    from: offsetToLineCol(text, off), to: offsetToLineCol(text, off),
    className: options.className ? String(options.className) : ""
  };
  this._markers.push(marker);
  this._renderMarkers();
  return {
    find: function () { return { line: marker.from.line, column: marker.from.column }; },
    clear: function () { self._removeMarker(marker.id); }
  };
};

MzEditor.prototype._renderMarkers = function () {
  var inner = this._markersInner;
  if (!inner) return;
  inner.innerHTML = "";
  if (!this._markers.length) return;
  var text = this.textarea.value;
  var lh = this._lineHeightPx();
  var cw = this._charWidth();
  var lines = text.split("\n");
  var starts = [0];
  for (var i = 0; i < lines.length - 1; i++) starts.push(starts[i] + lines[i].length + 1);
  for (var mi = 0; mi < this._markers.length; mi++) {
    var mk = this._markers[mi];
    var fOff = lineColToOffset(text, mk.from.line, mk.from.column);
    var tOff = lineColToOffset(text, mk.to.line, mk.to.column);
    if (mk.kind === "bookmark") {
      if (!mk.className) continue;
      var lc = offsetToLineCol(text, fOff);
      var bdiv = document.createElement("div");
      bdiv.className = "mz-marker mz-bookmark-visual " + mk.className;
      bdiv.style.left = (14 + (lc.column - 1) * cw) + "px";
      bdiv.style.top = (12 + (lc.line - 1) * lh) + "px";
      bdiv.style.height = lh + "px";
      inner.appendChild(bdiv);
      continue;
    }
    var fLine = Math.max(1, Math.min(mk.from.line, lines.length));
    var tLine = Math.max(1, Math.min(mk.to.line, lines.length));
    for (var ln = fLine; ln <= tLine; ln++) {
      var ls = starts[ln - 1], le = ls + lines[ln - 1].length;
      var ss = Math.max(fOff, ls), se = Math.min(tOff, le);
      if (se <= ss) continue;
      var div = document.createElement("div");
      div.className = "mz-marker " + mk.className;
      div.style.left = (14 + (ss - ls) * cw) + "px";
      div.style.top = (12 + (ln - 1) * lh) + "px";
      div.style.width = ((se - ss) * cw) + "px";
      div.style.height = lh + "px";
      inner.appendChild(div);
    }
  }
};

/* Gutter markers (CM5 setGutterMarker analogue): line is 1-based, value is
   a CSS class name or an HTMLElement (cloned). Pass null to clear one slot. */
MzEditor.prototype.setGutterMarker = function (line, gutterId, value) {
  line = Math.max(1, parseInt(line, 10) || 1);
  var id = gutterId || "lineNumbers";
  var key = line + "|" + id;
  if (value == null) delete this._gutterMarks[key];
  else this._gutterMarks[key] = value;
  this._renderGutter();
  return this;
};

MzEditor.prototype.clearGutterMarker = function (line, gutterId) {
  if (line == null) {
    this._gutterMarks = {};
  } else if (!gutterId) {
    var prefix = line + "|";
    for (var k in this._gutterMarks) if (k.indexOf(prefix) === 0) delete this._gutterMarks[k];
  } else {
    delete this._gutterMarks[line + "|" + gutterId];
  }
  this._renderGutter();
  return this;
};

MzEditor.prototype._applyGutterMarks = function () {
  var inner = this._gutterInner;
  if (!inner) return;
  var kids = inner.children;
  for (var j = 0; j < kids.length; j++) {
    var slot = kids[j].querySelector ? kids[j].querySelector(".mz-gutter-marker") : null;
    if (!slot) continue;
    var line = j + 1;
    slot.className = "mz-gutter-marker";
    slot.innerHTML = "";
    slot.style.display = "none";
    var found = false;
    for (var key in this._gutterMarks) {
      if (key.indexOf(line + "|") !== 0) continue;
      var v = this._gutterMarks[key];
      if (v && typeof v === "object" && v.nodeType === 1) slot.appendChild(v.cloneNode(true));
      else if (v) slot.className += " " + String(v);
      found = true;
    }
    var sev = this._lintGutter[line];
    if (sev) {
      var dot = document.createElement("span");
      dot.className = "mz-lint-dot mz-lint-dot-" + sev;
      slot.appendChild(dot);
      found = true;
    }
    if (found) slot.style.display = "";
  }
};

/* Stateful search cursor over the current value (CM5 getSearchCursor). */
MzEditor.prototype.getSearchCursor = function (query, fromPos, options) {
  var opts = {};
  if (options) for (var k in options) opts[k] = options[k];
  if (fromPos) opts.fromOffset = this._posToOffset(fromPos, this.textarea.value);
  return createSearchCursor(this.textarea.value, query, opts);
};

/* Register a linter: fn(code, language) -> [{from, to, message, severity}]
   with MZ Pos {line, column} (or {line, ch}); severity: error|warning|info.
   Runs debounced (lintDelay) after edits; diagnostics render as squiggle
   markers plus gutter dots. */
MzEditor.prototype.registerLinter = function (fn) {
  if (typeof fn !== "function") throw new TypeError("MzEditor.registerLinter: fn must be a function");
  this._linters.push(fn);
  return this;
};

MzEditor.prototype.clearLints = function () {
  this._markers = this._markers.filter(function (m) { return m.kind !== "lint"; });
  this._lintGutter = {};
  this._renderMarkers();
  this._renderGutter();
  return this;
};

MzEditor.prototype._allLinters = function () {
  var out = [];
  var lang = String(this.language || "").toLowerCase();
  this._linters.forEach(function (fn) { out.push(fn); });
  var globals = (typeof MZ_GLOBAL_LINTERS !== "undefined" && MZ_GLOBAL_LINTERS) ? MZ_GLOBAL_LINTERS : [];
  globals.forEach(function (g) {
    if (!g.language || g.language === lang) out.push(g.fn);
  });
  return out;
};

MzEditor.prototype._scheduleLint = function () {
  if (this._destroyed) return;
  var hasGlobals = typeof MZ_GLOBAL_LINTERS !== "undefined" && MZ_GLOBAL_LINTERS && MZ_GLOBAL_LINTERS.length;
  if (!this._linters.length && !hasGlobals) return;
  var self = this;
  if (this._lintTimer) clearTimeout(this._lintTimer);
  this._lintTimer = setTimeout(function () {
    self._lintTimer = 0;
    if (!self._destroyed) self._runLinters();
  }, this.options.lintDelay);
};

MzEditor.prototype._runLinters = function () {
  this._markers = this._markers.filter(function (m) { return m.kind !== "lint"; });
  this._lintGutter = {};
  var fns = this._allLinters();
  if (!fns.length) { this._renderMarkers(); this._renderGutter(); return; }
  var value = this.textarea.value;
  var self = this;
  var rank = { error: 3, warning: 2, info: 1 };
  fns.forEach(function (fn) {
    var diags = null;
    try { diags = fn(value, self.language); } catch (err) { diags = null; }
    if (!diags) return;
    diags.forEach(function (d) {
      if (!d || !d.from) return;
      var f = self._posToOffset(d.from, value);
      var t = d.to ? self._posToOffset(d.to, value) : f;
      if (t < f) { var tmp = f; f = t; t = tmp; }
      var sev = d.severity && rank[d.severity] ? d.severity : "error";
      var fp = offsetToLineCol(value, f);
      var tp = offsetToLineCol(value, t);
      self._markers.push({
        id: ++self._markerSeq, kind: "lint",
        from: fp, to: tp,
        className: "mz-lint mz-lint-" + sev
      });
      var cur = self._lintGutter[fp.line];
      if (!cur || rank[sev] > rank[cur]) self._lintGutter[fp.line] = sev;
    });
  });
  this._renderMarkers();
  this._renderGutter();
};

/* Clean-state tracking (CM5 isClean/markClean analogue). Construction and
   setValue mark the current content clean. */
MzEditor.prototype.isClean = function () {
  return this.textarea.value === this._cleanSnapshot;
};

MzEditor.prototype.markClean = function () {
  this._cleanSnapshot = this.textarea.value;
  return this;
};

MzEditor.prototype._updatePlaceholder = function () {
  var el = this._placeholderEl;
  if (!el) return;
  var show = !!this.options.placeholder && this.textarea.value.length === 0;
  el.hidden = !show;
  if (show) {
    var txt = String(this.options.placeholder);
    if (el.textContent !== txt) el.textContent = txt;
  }
};

MzEditor.prototype._positionRulers = function () {
  var el = this._rulersEl;
  if (!el) return;
  var rulers = this.options.rulers;
  if (!rulers || !rulers.length) {
    if (el.firstChild) el.innerHTML = "";
    this._rulersBuiltFor = 0;
    return;
  }
  var cw = this._charWidth();
  if (this._rulersBuiltFor === cw && el.childNodes.length === rulers.length) return;
  this._rulersBuiltFor = cw;
  el.innerHTML = "";
  rulers.forEach(function (col) {
    var d = document.createElement("div");
    d.className = "mz-ruler";
    d.style.left = (14 + col * cw) + "px";
    el.appendChild(d);
  });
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
  if (this.options.commandPalette) {
    this._toolbar.appendChild(makeButton("Commands", "Command palette (Ctrl+Shift+P)", function () { self.openCommandPalette(); }));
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
    if (e.key === "Enter") {
      e.preventDefault();
      if (self._search.mode === "goto") self._gotoLineFromInput();
      else self.findNext(e.shiftKey ? -1 : 1);
    }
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
  this._search.mode = mode === "replace" ? "replace" : (mode === "goto" ? "goto" : "find");
  this._searchbar.hidden = false;
  var replaceMode = this._search.mode === "replace";
  this._replaceControls.forEach(function (el) { el.style.display = replaceMode ? "" : "none"; });
  this._findInput.placeholder = this._search.mode === "goto" ? "Go to line (e.g. 12 or 12:5)" : "Find";
  this._search.query = this._findInput.value;
  this._refreshMatches(true);
  this._findInput.focus();
  this._findInput.select();
  return this;
};

MzEditor.prototype._gotoLineFromInput = function () {
  var match = /^\s*(\d+)(?:\s*:\s*(\d+))?/.exec(this._findInput.value || "");
  if (!match) return false;
  var lineCount = this.textarea.value.split("\n").length;
  var line = Math.max(1, Math.min(parseInt(match[1], 10) || 1, lineCount));
  var column = Math.max(1, parseInt(match[2] || "1", 10) || 1);
  this.setCursorPosition(line, column);
  var ta = this.textarea;
  var lh = this._lineHeightPx();
  var top = (line - 1) * lh;
  if (top < ta.scrollTop) ta.scrollTop = Math.max(0, top - lh);
  else if (top + lh > ta.scrollTop + ta.clientHeight) ta.scrollTop = top - ta.clientHeight + lh * 2;
  this._syncScroll();
  this.closeSearch();
  return true;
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
  if (this._search.mode === "goto") {
    this._search.matches = [];
    if (this._matchCount) this._matchCount.textContent = "";
    return;
  }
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
  if (this._search.mode === "goto") return null;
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
  this._reconcileValueChange("api");
  this._renderGutter();
  this._renderHighlight();
  this._syncCursor(false);
  this._flushChanges();
  if (this.options.preview) this._schedulePreview();
};

/* ---------------- event binding ---------------- */

MzEditor.prototype._bindEvents = function () {
  var self = this;
  var ta = this.textarea;

  this._on(ta, "input", function (e) {
    self._snippetStops = null;
    var origin = e && e.inputType ? self._originFromInputType(e.inputType) : "input";
    self._reconcileValueChange(origin);
    if (self._search.open) self._refreshMatches(false);
    else self._renderHighlight();
    self._syncCursor(false);
    self._flushChanges();
    if (self.options.preview) self._schedulePreview();
    self._updateAutocomplete(false);
  });

  this._on(ta, "scroll", function () { self._syncScroll(); }, { passive: true });
  this._on(ta, "keyup", function () { self._syncCursor(true); });
  this._on(ta, "click", function () { self._syncCursor(true); });
  this._on(ta, "focus", function () { self._syncCursor(true); });
  this._on(ta, "select", function () { self._syncCursor(true); });
  if (this._gutterInner) {
    this._on(this._gutterInner, "click", function (e) {
      var node = e.target && e.target.closest ? e.target.closest(".mz-gutter-line") : null;
      var line = 0;
      if (node) {
        var kids = self._gutterInner.children;
        for (var gi = 0; gi < kids.length; gi++) {
          if (kids[gi] === node) { line = gi + 1; break; }
        }
      }
      if (line > 0) self._emit("gutterClick", { line: line, gutterId: "lineNumbers" }, self);
    });
  }

  this._on(document, "fullscreenchange", function () {
    self._lineHeightPxCache = 0;
    self.refresh();
  });

  this._on(ta, "keydown", function (e) {
    var mod = e.ctrlKey || e.metaKey;
    var start = ta.selectionStart || 0;
    var end = ta.selectionEnd || 0;

    /* autocomplete / snippet / auto-close have priority over plain editing */
    if (self._ac.open && !e.altKey) {
      if (e.key === "ArrowDown") { e.preventDefault(); self._selectAcItem(self._ac.index + 1); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); self._selectAcItem(self._ac.index - 1); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); self._acceptAutocomplete(); return; }
      if (e.key === "Escape") { e.preventDefault(); self._closeAutocomplete(); return; }
    }
    if (e.key === "Tab" && !e.shiftKey && self._snippetStops) {
      if (self._tabSnippetForward()) { e.preventDefault(); return; }
    }
    if (self._dispatchExtraKey(e)) return;
    if (mod && e.key === " " && self.options.autocomplete) {
      e.preventDefault(); self._updateAutocomplete(true); return;
    }
    if (mod && e.shiftKey && (e.key === "P" || e.key === "p")) {
      e.preventDefault(); self.openCommandPalette(); return;
    }
    if (mod && e.shiftKey && (e.key === "F" || e.key === "f")) {
      e.preventDefault(); self._formatDocument(); return;
    }
    if (mod && !e.shiftKey && (e.key === "d" || e.key === "D")) {
      if (!ta.readOnly) { e.preventDefault(); self._duplicateLines(); }
      return;
    }
    if (mod && e.shiftKey && (e.key === "K" || e.key === "k")) {
      if (!ta.readOnly) { e.preventDefault(); self._deleteLines(); }
      return;
    }
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      if (!ta.readOnly) { e.preventDefault(); self._moveLines(e.key === "ArrowUp" ? -1 : 1); }
      return;
    }
    if (e.key === "Backspace" && self._handlePairBackspace(e, ta, start, end)) return;
    if (e.key === "Enter" && self._handlePairEnter(e, ta, start, end)) return;
    if (e.key === ">" && self._handleAutoCloseKey(e, ta, start, end)) return;
    if (MZ_PAIRS[e.key] || MZ_PAIR_CLOSERS[e.key]) {
      if (self._handleAutoCloseKey(e, ta, start, end)) return;
    }

    if (self._overwrite && !mod && !e.altKey && e.key.length === 1 && start === end && !ta.readOnly) {
      var och = ta.value[start];
      if (och && och !== "\n") {
        e.preventDefault();
        self._replaceRange(start, start + 1, e.key, start + 1, start + 1);
        self._afterEdit();
        return;
      }
    }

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

/* ---------------- autocomplete popup ---------------- */

MzEditor.prototype._buildAutocomplete = function () {
  var self = this;
  var popup = this._acPopup;
  var list = document.createElement("ul");
  list.className = "mz-ac-list";
  var detail = document.createElement("div");
  detail.className = "mz-ac-detail";
  popup.appendChild(list);
  popup.appendChild(detail);
  this._acList = list;
  this._acDetail = detail;
  this._on(popup, "mousedown", function (e) {
    var node = e.target && e.target.closest ? e.target.closest("[data-index]") : null;
    if (!node) return;
    e.preventDefault();
    self._ac.index = parseInt(node.getAttribute("data-index"), 10) || 0;
    self._acceptAutocomplete();
  });
};

MzEditor.prototype._charWidth = function () {
  if (this._charWidthCache > 0) return this._charWidthCache;
  var w = 8.4;
  try {
    var cs = getComputedStyle(this.textarea);
    var canvas = document.createElement("canvas");
    var ctx = canvas.getContext && canvas.getContext("2d");
    if (ctx) {
      ctx.font = cs.fontSize + " " + cs.fontFamily;
      var measured = ctx.measureText("M").width;
      if (measured > 0) w = measured;
    }
  } catch (e) { /* use fallback width */ }
  this._charWidthCache = w;
  return w;
};

MzEditor.prototype._updateAutocomplete = function (manual) {
  var ta = this.textarea;
  if (!this.options.autocomplete || ta.readOnly || (ta.selectionStart || 0) !== (ta.selectionEnd || 0)) {
    this._closeAutocomplete();
    return;
  }
  var offset = ta.selectionStart || 0;
  var result = getCompletions(ta.value, offset, this.language, {});
  var ctx = result.context;
  var open = manual || ctx.kind === "member" || ctx.kind === "tag" || (ctx.prefix || "").length > 0;
  if (!open || !result.items.length) {
    this._closeAutocomplete();
    return;
  }
  this._ac.open = true;
  this._ac.items = result.items;
  this._ac.context = ctx;
  this._ac.index = 0;
  this._acPopup.hidden = false;
  this._renderAcList();
  this._positionAutocomplete();
};

MzEditor.prototype._closeAutocomplete = function () {
  this._ac.open = false;
  this._ac.items = [];
  if (this._acPopup) this._acPopup.hidden = true;
};

MzEditor.prototype._renderAcList = function () {
  var list = this._acList;
  if (!list) return;
  while (list.firstChild) list.removeChild(list.firstChild);
  var self = this;
  this._ac.items.forEach(function (item, idx) {
    var li = document.createElement("li");
    li.className = "mz-ac-item" + (idx === self._ac.index ? " selected" : "");
    li.setAttribute("data-index", String(idx));
    var label = document.createElement("span");
    label.className = "mz-ac-label";
    label.textContent = item.label;
    var kind = document.createElement("span");
    kind.className = "mz-ac-kind";
    kind.textContent = item.kind;
    li.appendChild(label);
    li.appendChild(kind);
    list.appendChild(li);
  });
  var selected = this._ac.items[this._ac.index];
  if (this._acDetail) {
    if (selected) {
      var text = selected.detail || selected.kind;
      if (selected.kind === "snippet") text += "  ·  " + selected.insertText.split("\n")[0];
      this._acDetail.textContent = text;
      this._acDetail.style.display = "";
    } else {
      this._acDetail.style.display = "none";
    }
  }
  var current = list.children[this._ac.index];
  if (current && typeof current.scrollIntoView === "function") {
    try { current.scrollIntoView({ block: "nearest" }); } catch (e) { /* noop */ }
  }
};

MzEditor.prototype._selectAcItem = function (index) {
  var n = this._ac.items.length;
  if (!n) return;
  this._ac.index = ((index % n) + n) % n;
  this._renderAcList();
};

MzEditor.prototype._positionAutocomplete = function () {
  if (!this._ac.open || !this._acPopup || this._acPopup.hidden) return;
  var ta = this.textarea;
  var ctx = this._ac.context;
  if (!ctx) return;
  var lc = offsetToLineCol(ta.value, ctx.start);
  var lh = this._lineHeightPx();
  var cw = this._charWidth();
  var x = 14 + (lc.column - 1) * cw - ta.scrollLeft;
  var y = 12 + lc.line * lh - ta.scrollTop + 2;
  var w = 288;
  var h = this._acPopup.offsetHeight || (Math.min(this._ac.items.length, 8) * 28 + 30);
  var maxX = Math.max(4, ta.clientWidth - w - 4);
  if (x > maxX) x = maxX;
  if (x < 4) x = 4;
  if (y + h > ta.clientHeight - 4) {
    y = 12 + (lc.line - 1) * lh - ta.scrollTop - h - 2;
    if (y < 4) y = 4;
  }
  this._acPopup.style.left = x + "px";
  this._acPopup.style.top = y + "px";
};

MzEditor.prototype._acceptAutocomplete = function () {
  var item = this._ac.items[this._ac.index];
  var ctx = this._ac.context;
  if (!item || !ctx) return false;
  var ta = this.textarea;
  var start = ctx.start;
  var end = ta.selectionStart || 0;
  this._closeAutocomplete();
  this._snippetStops = null;
  if (item.kind === "snippet") {
    var expanded = expandSnippet(item.insertText);
    this._replaceRange(start, end, expanded.text, start + expanded.text.length, start + expanded.text.length);
    this._afterEdit();
    if (expanded.stops.length) this._activateSnippetStops(expanded.stops, start);
    else { ta.selectionStart = ta.selectionEnd = start + expanded.text.length; }
  } else {
    this._replaceRange(start, end, item.insertText, start + item.insertText.length, start + item.insertText.length);
    this._afterEdit();
  }
  return true;
};

MzEditor.prototype._activateSnippetStops = function (stops, baseOffset) {
  this._snippetStops = stops.map(function (s) {
    return { start: s.start + baseOffset, end: s.end + baseOffset };
  });
  this._snippetIndex = -1;
  this._tabSnippetForward();
};

MzEditor.prototype._applySnippetStop = function (index) {
  var stop = this._snippetStops[index];
  if (!stop) return;
  this.textarea.selectionStart = stop.start;
  this.textarea.selectionEnd = stop.end;
  this._snippetIndex = index;
  this._syncCursor(false);
};

MzEditor.prototype._tabSnippetForward = function () {
  if (!this._snippetStops || !this._snippetStops.length) return false;
  var next = this._snippetIndex + 1;
  if (next >= this._snippetStops.length) {
    this._snippetStops = null;
    return false;
  }
  this._applySnippetStop(next);
  if (next === this._snippetStops.length - 1) this._snippetStops = null;
  return true;
};

/* ---------------- auto-close brackets / quotes / HTML tags ---------------- */

var MZ_PAIRS = { "(": ")", "[": "]", "{": "}", '"': '"', "'": "'", "`": "`" };
var MZ_PAIR_CLOSERS = { ")": "(", "]": "[", "}": "{", '"': '"', "'": "'", "`": "`" };

MzEditor.prototype._handleAutoCloseKey = function (e, ta, start, end) {
  if (ta.readOnly || !this.options.autoCloseBrackets) return false;
  var ch = e.key;
  var value = ta.value;
  if (ch === ">") {
    if (start !== end) return false;
    var tag = htmlTagToClose(value, start);
    if (!tag) return false;
    e.preventDefault();
    var inserted = "></" + tag + ">";
    this._replaceRange(start, end, inserted, start + 1, start + 1);
    this._afterEdit();
    return true;
  }
  if (MZ_PAIR_CLOSERS[ch] && start === end && value[start] === ch) {
    e.preventDefault();
    ta.selectionStart = ta.selectionEnd = start + 1;
    this._syncCursor(false);
    return true;
  }
  if (MZ_PAIRS[ch]) {
    if (start !== end) {
      e.preventDefault();
      var selected = value.slice(start, end);
      var wrapped = ch + selected + MZ_PAIRS[ch];
      this._replaceRange(start, end, wrapped, start + wrapped.length, start + wrapped.length);
      this._afterEdit();
      return true;
    }
    if (ch === "'" && /[A-Za-z0-9_]/.test(value[start - 1] || "")) return false;
    e.preventDefault();
    var pair = ch + MZ_PAIRS[ch];
    this._replaceRange(start, end, pair, start + 1, start + 1);
    this._afterEdit();
    return true;
  }
  return false;
};

MzEditor.prototype._handlePairEnter = function (e, ta, start, end) {
  if (ta.readOnly || !this.options.autoCloseBrackets || start !== end) return false;
  var value = ta.value;
  var lineStart = value.lastIndexOf("\n", start - 1) + 1;
  var lineBefore = value.slice(lineStart, start);
  var trimmed = lineBefore.replace(/\s+$/, "");
  var opener = trimmed[trimmed.length - 1];
  var closerMap = { "{": "}", "(": ")", "[": "]" };
  if (!closerMap[opener]) return false;
  var after = value.slice(start);
  if (after.replace(/^\s+/, "").charAt(0) !== closerMap[opener]) return false;
  e.preventDefault();
  var outerIndent = leadingIndent(lineBefore);
  var unit = indentUnit(this.options.tabSize, outerIndent);
  var insert = "\n" + outerIndent + unit + "\n" + outerIndent;
  var cursor = start + 1 + outerIndent.length + unit.length;
  this._replaceRange(start, end, insert, cursor, cursor);
  this._afterEdit();
  return true;
};

MzEditor.prototype._handlePairBackspace = function (e, ta, start, end) {
  if (ta.readOnly || !this.options.autoCloseBrackets || start !== end) return false;
  var value = ta.value;
  var prev = value[start - 1] || "";
  var next = value[start] || "";
  if (MZ_PAIRS[prev] && MZ_PAIRS[prev] === next) {
    e.preventDefault();
    this._replaceRange(start - 1, start + 1, "", start - 1, start - 1);
    this._afterEdit();
    return true;
  }
  return false;
};

/* ---------------- line operations ---------------- */

MzEditor.prototype._applyLineOp = function (result) {
  var ta = this.textarea;
  if (result.text === ta.value) return;
  this._replaceRange(0, ta.value.length, result.text, result.start, result.end);
  this._afterEdit();
};

MzEditor.prototype._duplicateLines = function () {
  var ta = this.textarea;
  this._applyLineOp(duplicateLines(ta.value, ta.selectionStart || 0, ta.selectionEnd || 0));
};

MzEditor.prototype._deleteLines = function () {
  var ta = this.textarea;
  this._applyLineOp(deleteLines(ta.value, ta.selectionStart || 0, ta.selectionEnd || 0));
};

MzEditor.prototype._moveLines = function (direction) {
  var ta = this.textarea;
  this._applyLineOp(moveLines(ta.value, ta.selectionStart || 0, ta.selectionEnd || 0, direction));
};

MzEditor.prototype._transformCase = function (upper) {
  var ta = this.textarea;
  this._applyLineOp(transformSelectionCase(ta.value, ta.selectionStart || 0, ta.selectionEnd || 0, upper));
};

MzEditor.prototype._formatDocument = function () {
  var ta = this.textarea;
  var start = ta.selectionStart || 0;
  var formatted = formatDocument(ta.value, this.options.tabSize, this.language);
  if (formatted === ta.value) return;
  this._replaceRange(0, ta.value.length, formatted, Math.min(start, formatted.length), Math.min(start, formatted.length));
  this._afterEdit();
};

MzEditor.prototype._insertTextAtCursor = function (text) {
  var ta = this.textarea;
  var start = ta.selectionStart || 0;
  var end = ta.selectionEnd || 0;
  this._replaceRange(start, end, text, start + text.length, start + text.length);
  this._afterEdit();
};

/* ---------------- command palette ---------------- */

MzEditor.prototype.registerCommand = function (definition) {
  if (!definition || typeof definition.label !== "string" || typeof definition.run !== "function") {
    throw new TypeError("registerCommand: definition.label (string) and definition.run (function) are required");
  }
  this._customCommands.push({
    id: definition.id || ("custom-" + this._customCommands.length),
    label: definition.label,
    detail: definition.detail || "",
    shortcut: definition.shortcut || "",
    run: definition.run
  });
  return this;
};

/* ---------------- key bindings & named commands (CM5 parity) ----------------
   extraKeys / addKeyMap bind combos like "Ctrl-Alt-R" to a function fn(editor)
   (return false to let the event fall through) or to a command name string
   (palette command id, alias, or CM5-style named command below). */

MzEditor.prototype._normalizeKeyName = function (key) {
  if (key == null) return "";
  var k = String(key);
  if (k.length === 1) return k.toUpperCase();
  var low = k.toLowerCase();
  if (low === "space" || low === "spacebar") return "Space";
  if (low === "esc" || low === "escape") return "Esc";
  if (low === "arrowup" || low === "up") return "Up";
  if (low === "arrowdown" || low === "down") return "Down";
  if (low === "arrowleft" || low === "left") return "Left";
  if (low === "arrowright" || low === "right") return "Right";
  if (low === "return" || low === "enter") return "Enter";
  if (low === "del" || low === "delete") return "Delete";
  if (low === "pgup" || low === "pageup") return "PageUp";
  if (low === "pgdn" || low === "pagedown") return "PageDown";
  if (low === "backspace") return "Backspace";
  return k.charAt(0).toUpperCase() + k.slice(1);
};

MzEditor.prototype._normalizeCombo = function (combo) {
  var comboStr = String(combo);
  var parts = comboStr.indexOf("+") >= 0 ? comboStr.split("+") : comboStr.split("-");
  var ctrl = false, alt = false, shift = false, key = "";
  for (var i = 0; i < parts.length; i++) {
    var p = parts[i].trim().toLowerCase();
    if (!p) continue;
    if (p === "ctrl" || p === "control" || p === "cmd" || p === "meta" || p === "mod") ctrl = true;
    else if (p === "alt" || p === "option") alt = true;
    else if (p === "shift") shift = true;
    else key = parts[i].trim();
  }
  var out = [];
  if (ctrl) out.push("Ctrl");
  if (alt) out.push("Alt");
  if (shift) out.push("Shift");
  out.push(this._normalizeKeyName(key));
  return out.join("+");
};

MzEditor.prototype._comboFromEvent = function (e) {
  if (!e || !e.key || e.key === "Dead" || e.key === "Unidentified") return null;
  var out = [];
  if (e.ctrlKey || e.metaKey) out.push("Ctrl");
  if (e.altKey) out.push("Alt");
  if (e.shiftKey) out.push("Shift");
  var key = this._normalizeKeyName(e.key === " " ? "Space" : e.key);
  if (!key) return null;
  out.push(key);
  return out.join("+");
};

MzEditor.prototype._loadKeyBindings = function (map) {
  if (!map || typeof map !== "object") return;
  for (var combo in map) {
    if (Object.prototype.hasOwnProperty.call(map, combo)) {
      this._keyBindings[this._normalizeCombo(combo)] = map[combo];
    }
  }
};

/* Add or override key bindings ({combo: fn(editor)|"commandName"}). */
MzEditor.prototype.addKeyMap = function (map) {
  this._loadKeyBindings(map);
  return this;
};

MzEditor.prototype._dispatchExtraKey = function (e) {
  var combo = this._comboFromEvent(e);
  if (!combo || !Object.prototype.hasOwnProperty.call(this._keyBindings, combo)) return false;
  var binding = this._keyBindings[combo];
  if (typeof binding === "function") {
    var result = binding(this);
    if (result === false) return false;
    e.preventDefault();
    return true;
  }
  if (typeof binding === "string" && this._runCommandByName(binding)) {
    e.preventDefault();
    return true;
  }
  return false;
};

MzEditor.prototype._runCommandByName = function (name) {
  var aliases = {
    formatDocument: "format", duplicateLine: "duplicate-line", deleteLine: "delete-line",
    moveLineUp: "move-line-up", moveLineDown: "move-line-down",
    uppercaseSelection: "upper-case", lowercaseSelection: "lower-case",
    goToLine: "goto-line", toggleTheme: "toggle-theme", toggleMinimap: "toggle-minimap",
    toggleReadOnly: "toggle-readonly", togglePreview: "toggle-preview",
    selectAll: "select-all", copyAll: "copy-all", downloadFile: "download"
  };
  var target = aliases[name] || name;
  var named = this._namedCommands();
  if (named[target]) { named[target](); return true; }
  if (named[name]) { named[name](); return true; }
  var commands = this._allCommands();
  for (var i = 0; i < commands.length; i++) {
    if (commands[i].id === target || commands[i].id === name) {
      commands[i].run(this);
      return true;
    }
  }
  return false;
};

/* CM5-style named commands (usable from extraKeys/addKeyMap string bindings).
   Movement/deletion uses the pure offset helpers in renderer.js. */
MzEditor.prototype._namedCommands = function () {
  var self = this;
  function moveTo(fn) {
    return function () {
      var ta = self.textarea;
      var off = fn(ta.value, ta.selectionStart || 0);
      ta.selectionStart = ta.selectionEnd = off;
      self._syncCursor(true);
    };
  }
  function delRange(fn) {
    return function () {
      var ta = self.textarea;
      if (ta.readOnly) return;
      var s = ta.selectionStart || 0, e = ta.selectionEnd || 0;
      var r = fn(ta.value, s, e);
      if (r[0] === r[1] && s === e) return;
      self._replaceRange(r[0], r[1], "", r[0], r[0]);
      self._afterEdit();
    };
  }
  function lineStartOf(text, off) {
    var lc = offsetToLineCol(text, off);
    return lineColToOffset(text, lc.line, 1);
  }
  return {
    goLineLeft: moveTo(function (t, s) { return Math.max(0, s - 1); }),
    goCharLeft: moveTo(function (t, s) { return Math.max(0, s - 1); }),
    goLineRight: moveTo(function (t, s) { return Math.min(t.length, s + 1); }),
    goCharRight: moveTo(function (t, s) { return Math.min(t.length, s + 1); }),
    goLineStart: moveTo(function (t, s) { return lineStartOf(t, s); }),
    goLineStartSmart: moveTo(function (t, s) {
      var ls = lineStartOf(t, s);
      var nl = t.indexOf("\n", ls);
      var lineText = t.slice(ls, nl < 0 ? t.length : nl);
      var fnws = ls + leadingIndent(lineText).length;
      return s > fnws ? fnws : ls;
    }),
    goLineEnd: moveTo(function (t, s) {
      var le = t.indexOf("\n", s);
      return le < 0 ? t.length : le;
    }),
    goWordLeft: moveTo(function (t, s) { return wordLeftOffset(t, s); }),
    goWordRight: moveTo(function (t, s) { return wordRightOffset(t, s); }),
    goGroupLeft: moveTo(function (t, s) { return groupLeftOffset(t, s); }),
    goGroupRight: moveTo(function (t, s) { return groupRightOffset(t, s); }),
    delWordBefore: delRange(function (t, s, e) { return s !== e ? [s, e] : [wordLeftOffset(t, s), s]; }),
    delWordAfter: delRange(function (t, s, e) { return s !== e ? [s, e] : [s, wordRightOffset(t, s)]; }),
    delGroupBefore: delRange(function (t, s, e) { return s !== e ? [s, e] : [groupLeftOffset(t, s), s]; }),
    delGroupAfter: delRange(function (t, s, e) { return s !== e ? [s, e] : [s, groupRightOffset(t, s)]; }),
    killLine: delRange(function (t, s, e) {
      if (s !== e) return [s, e];
      var le = t.indexOf("\n", s);
      if (le < 0) le = t.length;
      if (s < le) return [s, le];
      return s < t.length ? [s, s + 1] : [s, s];
    }),
    transposeChars: function () {
      var ta = self.textarea;
      if (ta.readOnly) return;
      var t = ta.value, s = ta.selectionStart || 0;
      if ((ta.selectionEnd || 0) !== s || t.length < 2) return;
      var a, b, caret;
      if (s >= t.length) {
        if (s === 0 || t[s - 1] === "\n") return;
        a = s - 2; b = s; caret = s;
      } else {
        if (s === 0 || t[s - 1] === "\n" || t[s] === "\n") return;
        a = s - 1; b = s + 1; caret = s + 1;
      }
      if (a < 0) return;
      self._replaceRange(a, b, t.charAt(b - 1) + t.charAt(a), caret, caret);
      self._afterEdit();
    },
    openLine: function () {
      var ta = self.textarea;
      if (ta.readOnly) return;
      var t = ta.value, s = ta.selectionStart || 0;
      var le = t.indexOf("\n", s);
      if (le < 0) le = t.length;
      self._replaceRange(le, le, "\n", s, ta.selectionEnd || s);
      self._afterEdit();
    },
    newlineAndIndent: function () {
      var ta = self.textarea;
      if (ta.readOnly) return;
      var t = ta.value, s = ta.selectionStart || 0, e = ta.selectionEnd || 0;
      var ls = lineStartOf(t, s);
      var ins = "\n" + leadingIndent(t.slice(ls, s));
      self._replaceRange(s, e, ins, s + ins.length, s + ins.length);
      self._afterEdit();
    },
    indentMore: function () { self._indentCommand(false); },
    indentLess: function () { self._indentCommand(true); },
    toggleOverwrite: function () {
      self._overwrite = !self._overwrite;
      self._emit("overwriteToggle", self._overwrite, self);
    }
  };
};

MzEditor.prototype._indentCommand = function (dedent) {
  var ta = this.textarea;
  if (ta.readOnly) return;
  var res = applyIndentToSelection(ta.value, ta.selectionStart || 0, ta.selectionEnd || 0, this.options.tabSize, dedent);
  if (res.text !== ta.value) {
    this._replaceRange(0, ta.value.length, res.text, res.start, res.end);
    this._afterEdit();
  }
};

MzEditor.prototype._builtinCommands = function () {
  var self = this;
  function cmd(id, label, shortcut, run, detail) {
    return { id: id, label: label, shortcut: shortcut || "", detail: detail || "", run: run };
  }
  return [
    cmd("goto-line", "Go to Line…", "", function () { self.openSearch("goto"); }),
    cmd("find", "Find", "Ctrl+F", function () { self.openSearch("find"); }),
    cmd("replace", "Find and Replace", "Ctrl+H", function () { self.openSearch("replace"); }),
    cmd("format", "Format Document", "Ctrl+Shift+F", function () { self._formatDocument(); }),
    cmd("duplicate-line", "Duplicate Line", "Ctrl+D", function () { self._duplicateLines(); }),
    cmd("delete-line", "Delete Line", "Ctrl+Shift+K", function () { self._deleteLines(); }),
    cmd("move-line-up", "Move Line Up", "Alt+↑", function () { self._moveLines(-1); }),
    cmd("move-line-down", "Move Line Down", "Alt+↓", function () { self._moveLines(1); }),
    cmd("upper-case", "Transform to Uppercase", "", function () { self._transformCase(true); }),
    cmd("lower-case", "Transform to Lowercase", "", function () { self._transformCase(false); }),
    cmd("toggle-preview", "Toggle Preview Pane", "", function () {
      if (self.previewFrame) self.setPreviewMode(self.getPreviewMode() === "split" ? "edit" : "split");
    }),
    cmd("toggle-theme", "Cycle Theme", "", function () {
      var themes = ["dark", "light", "contrast", "monokai", "solarized"];
      self.setTheme(themes[(themes.indexOf(self.theme) + 1) % themes.length]);
    }),
    cmd("toggle-overwrite", "Toggle Overwrite Mode", "", function () {
      self._overwrite = !self._overwrite;
      self._emit("overwriteToggle", self._overwrite, self);
    }),
    cmd("toggle-minimap", "Toggle Minimap", "", function () { self.setMinimap(!self.options.minimap); }),
    cmd("toggle-readonly", "Toggle Read-Only", "", function () { self.setReadOnly(!self.options.readOnly); }),
    cmd("insert-datetime", "Insert Date & Time", "", function () {
      self._insertTextAtCursor(new Date().toLocaleString());
    }),
    cmd("download", "Download File", "Ctrl+S", function () { self.download(); }),
    cmd("copy-all", "Copy All", "", function () { self.copy(); }),
    cmd("select-all", "Select All", "Ctrl+A", function () { self.textarea.select(); }),
    cmd("clear", "Clear Editor", "", function () { self.clear(); }),
    cmd("fullscreen", "Toggle Fullscreen", "", function () { self.toggleFullscreen(); })
  ];
};

MzEditor.prototype._allCommands = function () {
  var globals = (typeof MZ_GLOBAL_COMMANDS !== "undefined" && MZ_GLOBAL_COMMANDS) ? MZ_GLOBAL_COMMANDS : [];
  return this._builtinCommands().concat(globals, this._customCommands);
};

MzEditor.prototype._buildPalette = function () {
  var self = this;
  var root = this._paletteEl;
  var input = document.createElement("input");
  input.type = "text";
  input.className = "mz-palette-input";
  input.placeholder = "Type a command…";
  input.setAttribute("aria-label", "Command palette");
  input.autocomplete = "off";
  var list = document.createElement("ul");
  list.className = "mz-palette-list";
  root.appendChild(input);
  root.appendChild(list);
  this._paletteInput = input;
  this._paletteList = list;

  this._on(input, "input", function () { self._filterPalette(input.value); });
  this._on(input, "keydown", function (e) {
    if (e.key === "ArrowDown") { e.preventDefault(); self._selectPaletteItem(self._palette.index + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); self._selectPaletteItem(self._palette.index - 1); }
    else if (e.key === "Enter") { e.preventDefault(); self._runSelectedPaletteCommand(); }
    else if (e.key === "Escape") { e.preventDefault(); self.closeCommandPalette(); }
  });
  this._on(list, "mousedown", function (e) {
    var node = e.target && e.target.closest ? e.target.closest("[data-index]") : null;
    if (!node) return;
    e.preventDefault();
    self._palette.index = parseInt(node.getAttribute("data-index"), 10) || 0;
    self._runSelectedPaletteCommand();
  });
};

MzEditor.prototype.openCommandPalette = function () {
  if (!this.options.commandPalette) return this;
  this._palette.commands = this._allCommands();
  this._palette.open = true;
  this._paletteEl.hidden = false;
  this._paletteInput.value = "";
  this._filterPalette("");
  this._paletteInput.focus();
  this._paletteInput.select();
  return this;
};

MzEditor.prototype.closeCommandPalette = function () {
  this._palette.open = false;
  this._paletteEl.hidden = true;
  this.textarea.focus();
  return this;
};

MzEditor.prototype._filterPalette = function (query) {
  var q = (query || "").toLowerCase();
  function fuzzy(label) {
    var idx = 0, hay = label.toLowerCase();
    for (var i = 0; i < hay.length && idx < q.length; i++) if (hay[i] === q[idx]) idx++;
    return idx >= q.length;
  }
  var matched = this._palette.commands.filter(function (c) {
    return !q || c.label.toLowerCase().indexOf(q) >= 0 || fuzzy(c.label);
  });
  matched.sort(function (a, b) {
    var pa = a.label.toLowerCase().indexOf(q) === 0 ? 0 : 1;
    var pb = b.label.toLowerCase().indexOf(q) === 0 ? 0 : 1;
    return pa - pb;
  });
  this._palette.filtered = matched;
  this._palette.index = 0;
  this._renderPaletteList();
};

MzEditor.prototype._renderPaletteList = function () {
  var list = this._paletteList;
  if (!list) return;
  while (list.firstChild) list.removeChild(list.firstChild);
  var self = this;
  if (!this._palette.filtered.length) {
    var empty = document.createElement("li");
    empty.className = "mz-palette-empty";
    empty.textContent = "No matching commands";
    list.appendChild(empty);
    return;
  }
  this._palette.filtered.forEach(function (command, idx) {
    var li = document.createElement("li");
    li.className = "mz-palette-item" + (idx === self._palette.index ? " selected" : "");
    li.setAttribute("data-index", String(idx));
    var label = document.createElement("span");
    label.className = "mz-ac-label";
    label.textContent = command.label;
    li.appendChild(label);
    if (command.shortcut) {
      var shortcut = document.createElement("span");
      shortcut.className = "mz-ac-kind";
      shortcut.textContent = command.shortcut;
      li.appendChild(shortcut);
    }
    list.appendChild(li);
  });
  var current = list.children[this._palette.index];
  if (current && typeof current.scrollIntoView === "function") {
    try { current.scrollIntoView({ block: "nearest" }); } catch (e) { /* noop */ }
  }
};

MzEditor.prototype._selectPaletteItem = function (index) {
  var n = this._palette.filtered.length;
  if (!n) return;
  this._palette.index = ((index % n) + n) % n;
  this._renderPaletteList();
};

MzEditor.prototype._runSelectedPaletteCommand = function () {
  var command = this._palette.filtered[this._palette.index];
  if (!command) return;
  this.closeCommandPalette();
  try { command.run(this); } catch (e) { /* command errors must not break the editor */ }
};

/* ---------------- minimap ---------------- */

MzEditor.prototype._buildMinimap = function () {
  var self = this;
  var minimap = this._minimap;
  function scrollToRatio(ratio) {
    var ta = self.textarea;
    var max = Math.max(0, ta.scrollHeight - ta.clientHeight);
    ta.scrollTop = ratio * max;
    self._syncScroll();
  }
  function ratioFromEvent(e) {
    var rect = minimap.getBoundingClientRect();
    if (!rect.height) return 0;
    return Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
  }
  this._on(minimap, "pointerdown", function (e) {
    self._minimapDrag = true;
    try { minimap.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
    scrollToRatio(ratioFromEvent(e));
  });
  this._on(minimap, "pointermove", function (e) {
    if (self._minimapDrag) scrollToRatio(ratioFromEvent(e));
  });
  this._on(minimap, "pointerup", function () { self._minimapDrag = false; });
  this._on(minimap, "pointercancel", function () { self._minimapDrag = false; });
};

var MZ_MINIMAP_COLORS_DARK = { keyword: "#c792ea", string: "#9ccc65", number: "#f78c6c", comment: "#565f6e", function: "#82aaff", tag: "#f07178", attribute: "#ffcb6b", property: "#ffcb6b", selector: "#82aaff", operator: "#89ddff", punctuation: "#8a94a8", plain: "#9aa4b4", value: "#9aa4b4", declaration: "#f07178" };
var MZ_MINIMAP_COLORS_LIGHT = { keyword: "#7c3aed", string: "#15803d", number: "#c2410c", comment: "#9aa4b2", function: "#2563eb", tag: "#dc2626", attribute: "#b45309", property: "#b45309", selector: "#2563eb", operator: "#0891b2", punctuation: "#94a3b8", plain: "#64748b", value: "#64748b", declaration: "#dc2626" };

MzEditor.prototype._renderMinimap = function () {
  if (!this.options.minimap || !this._minimapCanvas) return;
  var canvas = this._minimapCanvas;
  var ctx = canvas.getContext && canvas.getContext("2d");
  if (!ctx) return;
  var w = this._minimap.clientWidth, h = this._minimap.clientHeight;
  if (!w || !h) return;
  var dpr = Math.min((typeof window !== "undefined" && window.devicePixelRatio) || 1, 2);
  var needW = Math.round(w * dpr), needH = Math.round(h * dpr);
  if (canvas.width !== needW || canvas.height !== needH) { canvas.width = needW; canvas.height = needH; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  var value = this.textarea.value;
  var lines = value.split("\n");
  var lineStarts = [0];
  for (var i = 0; i < lines.length - 1; i++) lineStarts.push(lineStarts[i] + lines[i].length + 1);
  var maxLen = 1;
  lines.forEach(function (l) { if (l.length > maxLen) maxLen = l.length; });
  var lineH = h / Math.max(1, lines.length);
  var charW = w / maxLen;
  var colors = this.theme === "light" ? MZ_MINIMAP_COLORS_LIGHT : MZ_MINIMAP_COLORS_DARK;
  var tokens = tokenize(value, this.language, this._customTokenizer());
  var lineIdx = 0;
  tokens.forEach(function (tok) {
    while (lineIdx < lineStarts.length - 1 && tok.start >= lineStarts[lineIdx + 1]) lineIdx++;
    var slice = value.slice(tok.start, tok.end);
    if (!slice.trim()) return;
    var firstLine = slice.split("\n")[0];
    if (!firstLine.trim()) return;
    var col = tok.start - lineStarts[lineIdx];
    ctx.fillStyle = colors[tok.type] || colors.plain;
    ctx.fillRect(col * charW, lineIdx * lineH, Math.max(1, firstLine.length * charW), Math.max(1, lineH * 0.65));
  });
  this._positionMinimapViewport();
};

MzEditor.prototype._positionMinimapViewport = function () {
  if (!this.options.minimap || !this._minimapViewport) return;
  var ta = this.textarea;
  if (!ta.scrollHeight) return;
  var top = (ta.scrollTop / ta.scrollHeight) * 100;
  var height = Math.max(6, (ta.clientHeight / ta.scrollHeight) * 100);
  this._minimapViewport.style.top = top + "%";
  this._minimapViewport.style.height = Math.min(100 - top, height) + "%";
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

/* Global command-palette registry: CodeEditor.registerCommand(def). */
var MZ_GLOBAL_COMMANDS = [];

/* Global linter registry: CodeEditor.registerLinter(fn, language?). */
var MZ_GLOBAL_LINTERS = [];

function listLanguages() {
  var names = ["html", "css", "javascript", "mozhi", "json"];
  Object.keys(MZ_LANGUAGE_REGISTRY).forEach(function (name) {
    if (names.indexOf(name) < 0) names.push(name);
  });
  return names;
}

var CodeEditor = {
  version: "1.1.0",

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
   *   height: null,            // e.g. 480 or "480px"; default fills the parent
   *   placeholder: null,       // text shown while empty
   *   rulers: null,            // e.g. [80] vertical guides
   *   trailingWhitespace: false,
   *   extraKeys: null,         // { "Ctrl-Alt-R": fn(editor) | "commandName" }
   *   maxHighlightLength: 0,   // >0: long lines render unhighlighted
   *   lintDelay: 400           // ms debounce for linters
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

  /* Register a command for every editor's command palette (Ctrl+Shift+P).
     definition: { id?, label, shortcut?, detail?, run(editor) } */
  registerCommand: function (definition) {
    if (!definition || typeof definition.label !== "string" || typeof definition.run !== "function") {
      throw new TypeError("CodeEditor.registerCommand: definition.label (string) and definition.run (function) are required");
    }
    MZ_GLOBAL_COMMANDS.push({
      id: definition.id || ("global-" + MZ_GLOBAL_COMMANDS.length),
      label: definition.label,
      detail: definition.detail || "",
      shortcut: definition.shortcut || "",
      run: definition.run
    });
    return CodeEditor;
  },

  /* Register a linter for every editor (optionally only one language):
     fn(code, language) -> [{from, to, message, severity}] with MZ Pos
     {line, column}. See editor.registerLinter for details. */
  registerLinter: function (fn, language) {
    if (typeof fn !== "function") {
      throw new TypeError("CodeEditor.registerLinter: fn must be a function");
    }
    MZ_GLOBAL_LINTERS.push({ fn: fn, language: language ? String(language).toLowerCase() : null });
    return CodeEditor;
  },

  /* Headless highlighting (CM5 runmode analogue): returns escaped HTML with
     tok-* spans for embedding in documentation pages. */
  highlight: function (code, language) {
    return renderHighlighted(String(code == null ? "" : code), language || "plaintext", {});
  },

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
    getCompletions: getCompletions,
    getCompletionContext: getCompletionContext,
    expandSnippet: expandSnippet,
    htmlTagToClose: htmlTagToClose,
    touchedLineRange: touchedLineRange,
    duplicateLines: duplicateLines,
    deleteLines: deleteLines,
    moveLines: moveLines,
    transformSelectionCase: transformSelectionCase,
    formatDocument: formatDocument,
    bracketDepthMap: bracketDepthMap,
    computeChange: computeChange,
    adjustRangeOffsets: adjustRangeOffsets,
    createSearchCursor: createSearchCursor,
    htmlRegionAt: htmlRegionAt,
    htmlMixedRegions: htmlMixedRegions,
    wordLeftOffset: wordLeftOffset,
    wordRightOffset: wordRightOffset,
    groupLeftOffset: groupLeftOffset,
    groupRightOffset: groupRightOffset,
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
