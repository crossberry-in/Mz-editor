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
  commandPalette: true       /* Ctrl+Shift+P command palette */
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
  this._search = { query: "", replace: "", caseSensitive: false, matches: [], current: -1, open: false, mode: "find" };
  this._ac = { open: false, items: [], index: 0, context: null };
  this._snippetStops = null;
  this._snippetIndex = 0;
  this._palette = { open: false, commands: [], filtered: [], index: 0 };
  this._customCommands = [];
  this._charWidthCache = 0;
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
  this._renderMinimap();
  return this;
};

MzEditor.prototype.setMinimap = function (enabled) {
  this.options.minimap = !!enabled;
  this.element.setAttribute("data-minimap", enabled ? "true" : "false");
  if (enabled) this._renderMinimap();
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
    customTokenizer: this._customTokenizer(),
    colorizeBrackets: !!this.options.bracketColorization
  });
  this._code.innerHTML = html + "\n";
  this._syncScroll();
  this._renderMinimap();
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
