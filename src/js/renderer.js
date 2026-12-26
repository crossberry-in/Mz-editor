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
