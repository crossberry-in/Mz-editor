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
    self._snippetStops = null;
    if (self._search.open) self._refreshMatches(false);
    else self._renderHighlight();
    self._syncCursor(false);
    self._emit("change", self.getValue());
    if (self.options.preview) self._schedulePreview();
    self._updateAutocomplete(false);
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
    cmd("toggle-theme", "Cycle Theme (Dark/Light/Contrast)", "", function () {
      var themes = ["dark", "light", "contrast"];
      self.setTheme(themes[(themes.indexOf(self.theme) + 1) % themes.length]);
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
