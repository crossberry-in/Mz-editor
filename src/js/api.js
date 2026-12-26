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
