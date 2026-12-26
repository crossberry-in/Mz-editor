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
