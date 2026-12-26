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
