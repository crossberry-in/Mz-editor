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
