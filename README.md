# MZ Editor

A lightweight, reusable, browser-based code editor library delivered by **one CSS link and one script tag** — no npm install, no build step, no runtime dependencies for users.

Mozhi (`.mz`) is the primary language for the reusable core (configuration, keyword tables, indentation, search, and bracket logic in [`src/mozhi/`](src/mozhi/)). JavaScript in [`src/js/`](src/js/) is the browser bridge: DOM/text­area management, rendering, events, and the public `CodeEditor` API. CSS provides layout and themes.

## Documentation & demo site

GitHub Pages site (source: [`docs/`](docs/)): **https://crossberry-in.github.io/Mz-editor/** — live editor demo (loaded from the CDN build), [usage guide](https://crossberry-in.github.io/Mz-editor/usage.html) and [API reference](https://crossberry-in.github.io/Mz-editor/api.html).

## Quick start (jsDelivr CDN)

After a tagged GitHub release (e.g. `v1.1.0`):

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/crossberry-in/Mz-editor@v1.1.0/dist/editor.min.css">
<script src="https://cdn.jsdelivr.net/gh/crossberry-in/Mz-editor@v1.1.0/dist/editor.min.js"></script>

<div id="editor"></div>
<script>
  const editor = CodeEditor.create({
    element: "#editor",
    language: "html",
    theme: "dark",
    preview: true
  });
</script>
```

Unminified builds (`dist/editor.js`, `dist/editor.css`) are published alongside the minified ones for debugging.

### Integrity hashes (SRI)

Generate hashes for the exact files you pin, and add them as `integrity="sha256-…"` attributes:

```sh
openssl dgst -sha384 -binary dist/editor.min.js | openssl base64 -A
openssl dgst -sha384 -binary dist/editor.min.css | openssl base64 -A
```

Recompute on every release — the hashes change with the code. Release steps below include publishing `SHA256SUMS` sidecars.

## Features

- Textarea + syntax-highlighted `<pre>` overlay, line-number gutter, active-line highlighting
- Cursor position (line/column), line & character counts
- Horizontal + vertical scroll synchronization (overlay and gutter)
- Native undo/redo preserved (edits use `setRangeText` where supported)
- Auto-indentation on Enter, Tab / Shift+Tab, multi-line indent/dedent, configurable `tabSize`
- Dark, light, and high-contrast themes; multiple independent editor instances
- Syntax highlighting for **HTML, CSS, JavaScript, JSON, and Mozhi (.mz)** — comments, strings, numbers, keywords, functions, tags/attributes, selectors/properties — with all output HTML-escaped
- Bracket-pair highlighting at the cursor
- Find & replace (match count, next/previous, replace one/all, case-sensitive toggle)
- Sandboxed live preview (see [Preview security](#preview-security)), debounced, edit-only/split modes
- `Ctrl/⌘+S` download, copy-to-clipboard, read-only mode, fullscreen mode, dynamic resizing
- Events (`change` with CodeMirror-style change objects, `beforeChange` cancel/transform, batched `changes`, `save`, `ready`, `cursorChange`, `gutterClick`, `optionChange`) and a language-extension API
- **Autocomplete** (`Ctrl+Space` or while typing): context-aware suggestions for HTML (tags/attributes), CSS (properties/values), JavaScript & Mozhi (keywords, built-ins, members like `console.`), JSON (keys/values), and document-word completion for plain text — with snippets and `Tab` tab-stop navigation
- **Auto-close** brackets, quotes and HTML tags, skip-over closers, pair-split on Enter, pair-delete on Backspace
- **Command palette** (`Ctrl+Shift+P`, `commandPalette` option): format document, duplicate/delete/move lines, case transforms, theme cycling, go-to-line, and extensible custom commands (`CodeEditor.registerCommand`)
- **Bracket colorization** by nesting depth, **minimap** with click/drag scrolling (`minimap` option / `setMinimap()`), go-to-line (`Ctrl+Shift+P` → "Go to Line…")
- **CodeMirror-parity APIs**: `operation()` transaction batching, `replaceRange()`, edit-tracking `markText()`/`setBookmark()`, gutter markers + `gutterClick`, `extraKeys`/`addKeyMap()` with CM5-style named commands (`goWordLeft`, `killLine`, `transposeChars`, `toggleOverwrite`…), stateful `getSearchCursor()`, headless `CodeEditor.highlight()`, and a `registerLinter()` diagnostics API (squiggles + gutter dots)
- Mixed-mode HTML (JavaScript completion/highlighting inside `<script>`, CSS inside `<style>`), `placeholder`/`rulers`/`trailingWhitespace`/`maxHighlightLength` options, and `monokai` + `solarized` themes

### Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Tab` / `Shift+Tab` | Indent / dedent (selection-aware) |
| `Enter` | New line with auto-indent |
| `Ctrl/⌘+S` | Download the current file |
| `Ctrl+F` / `Ctrl+H` | Find / find & replace |
| `Ctrl+G` (`Shift+Ctrl+G`) | Next / previous match |
| `Ctrl+/` | Toggle line comment |
| `Ctrl+Space` | Open autocomplete (also opens while typing; `↑`/`↓` + `Enter`/`Tab` to accept) |
| `Ctrl+Shift+P` | Command palette (format, line ops, theme, go-to-line…) |
| `Ctrl+D` / `Ctrl+Shift+K` | Duplicate line / delete line |
| `Alt+↑` / `Alt+↓` | Move line(s) up / down |
| `Ctrl+Shift+F` | Format document |
| `Esc` | Close autocomplete / palette / search, exit fallback fullscreen |

## Public API

```js
const editor = CodeEditor.create({
  element: "#editor",     // CSS selector, element, or existing <textarea> (required)
  language: "html",       // html | css | javascript | mozhi | json | custom (default "html")
  theme: "dark",          // dark | light | contrast (default "dark")
  value: "",              // initial content
  preview: false,         // show the preview pane
  previewMode: "split",   // "split" | "edit"
  previewDelay: 400,      // preview debounce, ms
  lineNumbers: true,
  tabSize: 2,
  readOnly: false,
  showStatusBar: true,
  toolbar: false,         // built-in toolbar (auto-enabled when preview: true)
  height: null,            // e.g. 480 or "60vh"; default fills the parent
  placeholder: null,        // text shown while empty
  rulers: null,             // e.g. [80]
  trailingWhitespace: false,
  extraKeys: null,          // { "Ctrl-Alt-R": fn(editor) | "commandName" }
  maxHighlightLength: 0,    // >0: long lines render unhighlighted
  lintDelay: 400            // ms debounce for linters
});

editor.getValue();
editor.setValue("<h1>Hello</h1>");
editor.setLanguage("javascript");  editor.getLanguage();
editor.setTheme("dark");           editor.getTheme();
editor.focus();  editor.blur();
editor.clear();
editor.refresh();
editor.getCursorPosition();        // { line, column } (1-based)
editor.setCursorPosition(3, 5);
editor.setReadOnly(true);
editor.copy();                     // -> Promise<boolean>
editor.download("main.mz");        // -> filename (also emits "save")
editor.openSearch("find" | "replace");
editor.findNext(1);                // direction: 1 | -1
editor.replaceCurrent();
editor.replaceAll();
editor.setPreviewMode("edit");     // "edit" | "split"
editor.updatePreview();
editor.toggleFullscreen();         editor.isFullscreen();
editor.on("change", (value) => { /* … */ });
editor.on("save", (value) => { /* … */ });
editor.on("ready", (instance) => { /* fired after create() returns */ });
editor.on("cursorChange", ({ line, column, offset }) => { /* … */ });
editor.off("change", handler);
editor.destroy();                  // removes DOM/listeners, restores an adopted <textarea>
```

### Language extension API

```js
CodeEditor.registerLanguage("todo", {
  // Return tokens as { type, text } (contiguous) or { type, start, end }.
  tokenizer(text) {
    return [{ type: "keyword", text: "TODO" }, { type: "plain", text: text.slice(4) }];
  }
});
const editor = CodeEditor.create({ element: "#editor", language: "todo" });
```

Token types map to CSS classes `tok-keyword`, `tok-string`, `tok-number`, `tok-comment`, `tok-function`, `tok-tag`, `tok-attribute`, `tok-property`, `tok-selector`, `tok-operator`, `tok-punctuation`, `tok-declaration`, `tok-value`, `tok-plain`. Custom themes are plain CSS overrides of these classes under your own `[data-theme="…"]` selectors.

## Preview security

Previewed code is **untrusted**. The preview runs in an `<iframe sandbox="allow-scripts">` whose document is supplied via `srcdoc` (no server round-trip, no network). `allow-same-origin` is **never** granted by the default preview, so preview scripts cannot access the host page, its DOM, cookies, or storage. Treat the preview pane as a hostile-content sandbox, not as part of your app.

All user code rendered into the highlight overlay is HTML-escaped before insertion (`& < > " '`), and JavaScript/CSS samples wrapped by the preview builder neutralize `</script>` / `</style>` sequences.

## Architecture (Mozhi-first)

```
src/mozhi/                 Mozhi core — canonical reusable logic
  utils.mz                   escaping (order matters), line/indent helpers
  tokenizer.mz               keyword tables + word classification
  indentation.mz             auto-indent rules
  search.mz                  occurrence counting / find-lines
  brackets.mz                bracket pairs + balance
  editor.mz                  default configuration, supported languages/themes
src/js/                    JavaScript browser bridge
  renderer.js                tokenizers + escaped rendering; pure text core
                             (search, brackets, indentation) mirroring src/mozhi/
  editor.js                  instance DOM, overlay/gutter/status, public methods
  events.js                  keyboard, search & replace UI, toolbar
  preview.js                 sandboxed preview (allow-scripts only)
  api.js                     CodeEditor global, factory, registerLanguage
src/css/
  editor.css                 layout/components (exactly one size: fill parent)
  themes.css                 dark/light/contrast token palettes
packages/mz-editor-core/   reusable Mozhi package re-exporting the core (package.mz)
dist/                      built CDN artifacts (editor.js/.min.js, editor.css/.min.css)
playground/                standalone demo using the shipped dist files
tests/                     node tests + tests/mozhi/core_test.mz
mz.toml                    project/editor configuration
mozhi.toml                 Mozhi toolchain package manifest
scripts/build.mjs          dist builder (terser when installed, safe fallback otherwise)
scripts/verify-mozhi.sh    Mozhi build/verify driver for release machines
```

### Mozhi toolchain status — read before building MZX

The `.mz` core targets the **shipped Mozhi interpreter** runtime documented at [crossberry-in/mz-docs](https://github.com/crossberry-in/mz-docs) (values, string methods, arrays/maps, `pub fn`, file/package imports). The experimental native (scalar) compiler pipeline currently documents a smaller subset — no imports, no collections, no dynamic strings — so the core is **not** claimed to compile under it yet.

Browsers cannot execute `.mz`/MZX directly, so per the project rules the shipped browser library is the JS bridge in `src/js/` implementing the same logic (keyword tables, escape order, indent/bracket/search rules) — Mozhi is never silently assumed to transpile to JavaScript.

To build and verify with a real compiler (requires `mz`/`mozhi` on PATH):

```sh
mozhi --version                       # or: mz --version
mz tests/mozhi/core_test.mz           # core smoke tests -> "ALL PASS"
mz pkg build --format source .        # validate sources + manifest
mz pkg build --format source packages/mz-editor-core
mz pkg verify  packages/mz-editor-core/build/*.mzx   # after an MZX build
mz pkg inspect packages/mz-editor-core/build/*.mzx
./scripts/verify-mozhi.sh             # all of the above; MZ_STRICT=1 fails when mz is absent
```

MZX *binary* (library) builds require a `[build]` section with a compiled module (see the official MZX build guide); this project ships the Mozhi **source** package and does not fabricate `.mzx` artifacts that were not produced by the real toolchain. In environments without the compiler (including the sandbox this release was assembled in, where release-asset downloads are blocked), `npm test` skips the Mozhi execution test explicitly instead of claiming verification.

## Playground

The playground ([`playground/index.html`](playground/index.html)) loads the same `dist/` files external projects use via CDN. Serve the repo root with any static server — no dev server is required by the library itself:

```sh
npm run playground   # python3 -m http.server 8000 --bind 0.0.0.0
# open http://localhost:8000/playground/
```

It includes language/theme selectors, live preview toggle, reset/copy/download/fullscreen, and responsive layout.

## Development

Requirements: Node.js ≥ 18 (development only; browser users need nothing).

```sh
npm install     # dev-only: terser (minification) + jsdom (DOM tests)
npm run build   # rebuild dist/ from src/
npm test        # tokenizer/core/API/DOM tests + Mozhi source checks
```

`npm test` currently reports **31 passing, 1 skipped** (2026-12-26): the skip is the Mozhi-interpreter execution test, skipped only when no `mz` binary is installed (see above). DOM tests run under jsdom; the shipped library has **zero runtime dependencies**.

Edit `src/`, never `dist/` (dist is regenerated by `scripts/build.mjs` in this order: `renderer → editor → events → preview → api`, wrapped in one IIFE).

### Browser compatibility

Modern evergreen browsers (current Chrome/Edge/Firefox/Safari). The library targets ES2020-era DOM APIs with fallbacks (`setRangeText`, `AbortController`, Fullscreen API, clipboard API); Internet Explorer is not supported.

## Creating a release

1. Bump the version in **all** of: `package.json`, `src/js/api.js` (`CodeEditor.version`), `scripts/build.mjs` (`VERSION`), `mozhi.toml`, `mz.toml`, `packages/mz-editor-core/mozhi.toml`.
2. `npm run build && npm test` — all green (Mozhi parts verified where a compiler exists: `./scripts/verify-mozhi.sh`).
3. Commit, then tag and publish:
   ```sh
   git tag v1.1.0
   git push origin v1.1.0
   gh release create v1.1.0 dist/editor.js dist/editor.min.js dist/editor.css dist/editor.min.css --title "MZ Editor v1.1.0" --notes "…"
   ```
4. Publish SRI hashes / `SHA256SUMS` for the four dist files in the release notes (commands above).
5. jsDelivr serves `https://cdn.jsdelivr.net/gh/crossberry-in/Mz-editor@v1.1.0/…` automatically from the tag (first fetch may take a moment; purge via jsDelivr's API if you re-tag).

## Roadmap / extensibility

Designed to grow without breaking the API: Python/TypeScript/XML tokenizers (`registerLanguage`), autocomplete, code folding, multiple tabs, diff viewer, minimap, lint integration, a plugin system, custom themes (CSS-only today), collaborative editing, and mobile improvements. Language tokenizers are registry-based so new languages never require editing the core editor.

A full comparison against CodeMirror 5 — architecture, feature gaps, and a phased upgrade roadmap that keeps MZ Editor lightweight — lives in [UPGRADE-ANALYSIS.md](UPGRADE-ANALYSIS.md).

## License

MIT — see [LICENSE](LICENSE). © 2026 crossberry-in.
