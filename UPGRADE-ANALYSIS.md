# CodeMirror 5 — Full Analysis & MZ Editor Upgrade Plan

> Source analyzed: **CodeMirror 5.65.21** — cloned from
> `github.com/codemirror/codemirror5.git` and cross-verified against the official
> `codemirror@5` npm tarball (the `code.haverbeke.berlin` host is unreachable from
> this sandbox). Every shared JS file is identical between the two except 4 files
> differing only in a comment URL. Note: git `lib/` ships only CSS —
> `lib/codemirror.js` is the rollup build artifact published to npm.
> Compared against MZ Editor v1.0.0 as of commit `9ffe462`.
> Recorded because of the standing rule in `MEMORY.md`: analyze first, then upgrade in
> phases — with docs updated and pushed alongside every feature, no skipping.

---

## 1. TL;DR verdict

- CodeMirror 5 is a **complete editor platform**: a chunked document model with its own
  history, viewport-only rendering, dual input models, a stateful stream-tokenizer mode
  system, **122 modes, 56 addons, 65 themes, 3 keymaps, 56 options, ~57 built-in
  commands, 17 editor events**.
- It is also **heavy**: core alone is **402 KB unminified**; core + modes + addons +
  keymaps total **≈2.2 MB** of JavaScript. MZ Editor's entire dist is 114 KB
  (67 KB minified). Copying CM5 wholesale would destroy MZ's core promise
  (*one CSS link + one script tag, zero dependencies, lightweight*).
- CM5 is in **maintenance mode upstream** — its own README points to CodeMirror 6 as
  the successor. So the right strategy is: **adopt CM5's API ideas and feature designs
  (re-implemented in MZ's own Mozhi-first architecture), not its code or its size.**
- MZ already matches or beats CM5 in: zero-dependency single file, context-aware
  autocomplete with snippets (CM5 needs 3 separate hint addons for this),
  command palette, minimap, bracket colorization, sandboxed live preview,
  Mozhi-language support (CM5 has none).
- Biggest gaps worth closing, in order: **(1)** change-object events + `beforeChange`
  hook, **(2)** operations batching, **(3)** text markers/bookmarks/gutter markers
  API, **(4)** mixed-mode tokenizing (CSS/JS inside `<style>`/`<script>`),
  **(5)** lint/diagnostics hook API, **(6)** `extraKeys` bindings, placeholder,
  rulers, trailing-whitespace. True multi-cursor and folding require replacing the
  textarea input model — a Phase-3 architectural decision, not a patch.

---

## 2. CodeMirror 5 by the numbers (measured from 5.65.21 source)

| Component | Count / size |
|---|---|
| Core (`lib/codemirror.js`, built from 10,374 lines in `src/`) | **402 KB** unminified |
| Modes (`mode/`) | **122** (xml 13 KB, css 40 KB, javascript 39 KB …) |
| Addons (`addon/`) | **56 JS files** in 15 categories |
| Keymaps (`keymap/`) | 3 — emacs 16 KB, sublime 27 KB, **vim 232 KB** |
| Themes (`theme/`) | **65** |
| Core + modes + addons + keymaps | **≈2.2 MB** unminified JS |
| Options | **56** |
| Built-in commands | **~57** (`goLineUp`, `delWordBefore`, `transposeChars`, …) |
| Editor events | **17** (see §3.5) |

MZ Editor for comparison: **114 KB** unminified total dist (67 KB minified JS),
17 options, 5 languages + plaintext, 3 themes, 4 events, 25+ public methods.

---

## 3. CM5 architecture — how it actually works

### 3.1 Document model (`src/model/`)
- The document is a **chunked tree of lines**: `LeafChunk` nodes hold line objects;
  branch nodes (≤10 children) index by *height*, so line ↔ position conversion is
  logarithmic. Line objects cache their text, marks, state and rendered DOM.
- **`Doc` is a separate object from the editor view.** Docs can be swapped
  (`swapDoc`), shared, and linked — a view renders a doc, but the doc is the data.
- **History is first-class**: every edit is a *change object*
  `{from, to, text, removed, origin}`; undo/redo walk these, coalescing edits that
  happen within `historyEventDelay` (default 500 ms) into one undo step. Selection
  snapshots are stored with each history event. Events: `historyAdded`, plus
  clean-markers (`isClean()` / `markClean()` generation tracking). `undoDepth`
  caps memory.
- **Selection is always a list** (`listSelections()`, `setSelections()`,
  `addSelection()`): CM5 has *multiple cursors by design*, a primary range index,
  and options like `selectionsMayTouch`, `pasteLinesPerSelection`.

### 3.2 Change pipeline & operations
- All edits flow through one path that fires **`beforeChange`** — handlers may
  *mutate or cancel* the change object (input filtering, auto-formatting,
  lint-on-type hooks) — then `change`, then a batched `changes` event with an
  array of all change objects.
- **`cm.operation(fn)`** batches arbitrary API calls into one atomic transaction:
  single render, single undo entry, consistent intermediate state. This is CM5's
  most-copied idea (survives in CM6 as transactions).

### 3.3 Rendering (`src/display/`)
- **Only viewport lines exist in the DOM** (`updateDisplayIfNeeded` builds a
  *display update* and diffs it). Off-screen lines get estimated heights.
- Highlighting runs **incrementally in the background** (`highlight_worker.js`
  steps through lines when idle, with per-line cached mode states via
  `copyState`/`getContextBefore`); `workTime`/`workDelay` budget it, and
  `maxHighlightLength` refuses to tokenize huge lines.
- Measurement results (cursor coords, char bounds) are cached and invalidated by
  changes; `scrollIntoView` is viewport-aware. This is how CM5 stays smooth on
  100k-line files — at the cost of substantial complexity.

### 3.4 Input (`src/input/`)
- **Two interchangeable input models**: `TextareaInput` (desktop default) and
  `ContentEditableInput` (default on mobile) behind one internal interface
  (`inputStyle` option; can't be switched at runtime). Hidden-input + rendered
  divs; IME composition, autocorrect/spellcheck flags all handled explicitly.
- Key handling is a **keymap chain**: keymaps are data
  (`{"Ctrl-Z": "undo", "Shift-Tab": "indentLess"}`), chained with fallbacks,
  bound to the ~57-command registry; `extraKeys` lets apps add bindings.
  Emacs/Sublime/Vim are just data+state-machine addons on top.

### 3.5 Modes & tokenizing (`src/modes.js`, `mode/`)
- A mode is a **stateful stream tokenizer**: `token(stream, state) → style`,
  with `startState`, `copyState`, `electricChars`, `indent`, `fold`, `innerMode`.
  State flows line-to-line; styles become CSS classes (`cm-keyword`, …).
- Registry: `defineMode`, `defineMIME` (`text/html`, `application/json`…),
  `resolveMode(spec)` accepts name, MIME, or `{name, …config}` object.
- **Composition**: `multiplex` (run different modes in different regions),
  **overlay modes** (a second tokenizer layered on top — e.g. markdown code),
  and *mixed modes* like `htmlmixed` (XML host + CSS in `<style>` + JS in
  `<script>`). `defineSimpleMode` is a tiny regex-DSL for writing modes.
- `runmode` addons expose the *same* tokenizers headlessly (string/DOM
  highlighting without an editor) — used by blogs/docs generators.

### 3.6 Extension surface
- Prototype **extensions** (`cm.defineExtension`), **helpers** registries keyed by
  type (`registerHelper("hint", …)`, `"lint"`, `"fold"`, `"modeOption"`, …),
  options with change callbacks, and a simple signal emitter.
- Events (17): `beforeChange`, `beforeSelectionChange`, `change`, `changes`,
  `cursorActivity`, `keyUp/keyDown/keyPress`, `scroll`, `scrollCursorIntoView`,
  `update`, `viewportChange`, `renderLine`, `gutterClick`, `gutterContextMenu`,
  `focus`, `blur`, `refresh`, `optionChange`, `overwriteToggle`, `swapDoc`,
  `historyAdded`.

### 3.7 Addons inventory (56 files, by category)

| Category | Addons | What they add |
|---|---|---|
| edit | closebrackets, closetag, matchbrackets, matchtags, trail­ingspace, continuelist | auto-close pairs/tags, bracket highlight, trailing-ws marks, list continuation |
| hint | show-hint, anyword-hint, css-hint, html-hint, xml-hint, javascript-hint, sql-hint | completion popup UI + per-language sources |
| fold | foldcode, foldgutter, brace/comment/indent/markdown/xml-fold | code folding engine + gutter arrows + per-language fold rules |
| search | search, searchcursor, match-highlighter, jump-to-line, matches­onscrollbar | find/replace UI, cursor API, occurrence highlight, scrollbar marks |
| lint | lint + css/html/javascript/json/coffeescript/yaml-lint | async diagnostics → gutter markers + squiggles |
| display | fullscreen, panel, placeholder, rulers, autorefresh | panels, placeholder text, vertical rules |
| selection | active-line, mark-selection, selection-pointer | active-line styling, multi-range highlight, pointer selection |
| scroll | annotatescrollbar, scrollpastend, simplescrollbars | scrollbar annotations, overscroll room, custom bars |
| mode | simple, multiplex, overlay, loadmode | mode DSL, region/overlay composition, lazy loader |
| runmode | runmode, colorize | headless highlighting |
| merge | merge | diff/merge view (two docs + diff algorithm) |
| tern | tern, worker | deep JS intelligence via Tern server/worker |
| comment | comment, continuecomment | toggle comment, `/* */` continuation |
| dialog, wrap | dialog, hardwrap | prompt UI helper, hard-wrap paragraphs |

### 3.8 Markers, widgets, bookmarks (`src/model/mark_text.js`, `line_widget.js`)
- `doc.markText(from, to, {className, replacedWith, clearOnEnter, inclusiveLeft…})`
  — styled ranges that **track edits** (grow/shrink/move with the text).
- `doc.setBookmark(pos)` — zero-width anchored marker; `cm.setGutterMarker(line,
  gutterId, element)` — breakpoint/diagnostic dots; `addLineWidget` — arbitrary
  DOM injected above/below a line (used by lint popups, diff chunks).
- `renderLine` event lets apps fully customize line DOM.

---

## 4. Feature comparison: CM5 vs MZ Editor today

Legend: ✅ have · 🟡 partial/lite · ❌ missing · ⛔ blocked by textarea model

| Capability | CM5 | MZ Editor | Notes |
|---|---|---|---|
| Highlighting (core langs) | ✅ 122 modes | ✅ html/css/js/mozhi/json + plaintext | MZ tokenizers are regex-level, not stateful stream parsers |
| Mixed modes (`<script>` as JS…) | ✅ htmlmixed/multiplex | ❌ (tokenizes whole doc as one language) | Phase 2 — renderer-only work |
| Autocomplete | 🟡 needs hint addons per language | ✅ built-in popup, 6 contexts, snippets+tabstops | **MZ ahead** |
| Snippets | ❌ (no built-in) | ✅ `$1`/`${1:d}`/`$0` tab-stops | **MZ ahead** |
| Command palette | ❌ (dialog addon only) | ✅ Ctrl+Shift+P + `registerCommand` | **MZ ahead** |
| Minimap | ❌ | ✅ canvas strip, click/drag | **MZ ahead** |
| Bracket colorization | ❌ (matchbrackets highlights one pair) | ✅ rainbow by depth | MZ ahead |
| Auto-close / auto-tag | ✅ addons | ✅ built-in (pairs, quotes, tags, Enter-split…) | parity |
| Search/replace UI | ✅ addon | ✅ built-in bar + goto-line | parity |
| Line operations | ✅ commands (~57) | 🟡 duplicate/delete/move/case/format via palette | grow command list (Phase 1) |
| Change events with change objects | ✅ `change`/`changes` + origin | 🟡 `change` (value only, no from/to/text) | **Phase 1 gap** |
| `beforeChange` (mutate/cancel edits) | ✅ | ❌ | Phase 1 — synthesize diffs from snapshots |
| `operation()` transaction batching | ✅ | ❌ (implicit via setRangeText) | Phase 1 |
| Multiple cursors / rectangular selection | ✅ core model | ⛔ textarea = single selection | Phase 3 (input rewrite) |
| Code folding | ✅ addon family | ⛔ textarea line model | Phase 3 |
| Text markers / bookmarks | ✅ core model | ❌ | Phase 1–2 (render-time spans + position tracking) |
| Gutter markers & gutter click | ✅ | ❌ (gutter is passive) | Phase 1 |
| Line widgets | ✅ | ❌ | Phase 3 |
| Lint/diagnostics API | ✅ addon + helpers | ❌ | Phase 2 — new `registerLinter` |
| Headless highlight (`runmode`) | ✅ | 🟡 internals not exported | Phase 2 — expose `CodeEditor.highlight(code, lang)` |
| Mode/MIME registry + aliases | ✅ `defineMode`/`defineMIME` | 🟡 `registerLanguage(name, fn)` only | Phase 2 — add mime/alias spec |
| Keymap API / `extraKeys` / vim-emacs-sublime | ✅ chain + 3 keymaps | 🟡 fixed shortcuts + palette shortcuts | Phase 1 `extraKeys`; vim = never (size) |
| Undo history model & API | ✅ change-tree, `undoDepth`, clean marks | 🟡 native textarea undo (opaque) | Phase 2 partial (`isClean`, depth n/a) |
| Viewport rendering (huge files) | ✅ visible lines only | ❌ renders all lines (overlay) | Phase 3; mitigate with `maxHighlightLength`-style guard now |
| Line wrapping | ✅ | ✅ (overlay & textarea wrap together) | parity-ish; verify long-line perf |
| Themes | ✅ 65 CSS themes | 🟡 3 built-in, CSS-variable based | Phase 1 — ship 4–6 more themes (CSS only, cheap) |
| Multiple instances / docs | ✅ swapDoc, linked docs | ✅ instances; ❌ shared doc | Phase 3 for shared docs |
| Diff/merge view | ✅ merge addon | ❌ | Phase 4 (reuse two instances + core diff) |
| Mobile | ✅ contenteditable model | 🟡 textarea + popup (works, simpler) | parity for v1 goals |
| Live preview (HTML sandbox) | ❌ | ✅ sandboxed iframe preview | **MZ ahead** |
| File size (unmin core) | 402 KB core (+modes/addons) | **114 KB everything** | MZ's moat — protect it |

---

## 5. MZ's constraints — what CM5 designs can and cannot survive here

1. **Textarea + `<pre>` overlay is the product.** It gives native undo, native
   selection behaviors, IME and mobile keyboards for free, in ~1/4 the code.
   Cost: **one selection range, line-for-line overlay alignment** — no true
   multi-cursor, no folding, no line widgets, no viewport culling.
2. **Size budget is a feature.** Dist is 114 KB unmin / 67 KB min. Any upgrade
   must justify its bytes; rule of thumb: keep minified JS under ~90 KB.
3. **Mozhi-first.** New logic that is pure (diff, markers math, search cursor,
   lint rules) belongs in `src/mozhi/` with a JS bridge, mirroring existing
   modules. CM5 code (MIT licensed) may *inform* designs but is not copied in.
4. **Backward-compatible public API.** `CodeEditor.create` options/methods/events
   only grow; docs updated + pushed in the same change (MEMORY.md rule), guarded
   by the docs-coverage CI test.

---

## 6. Upgrade roadmap (phased)

> **Status (2026-12-26): Phase 1 and Phase 2 are implemented in MZ Editor v1.1.0**
> (change pipeline + `beforeChange`, `changes` batching, `operation()`, `replaceRange()`,
> text markers/bookmarks, gutter markers + `gutterClick`, `extraKeys`/`addKeyMap()` with
> CM5-style named commands, placeholder/rulers/trailing-whitespace, monokai + solarized
> themes, SearchCursor API, mixed-mode HTML highlighting/completion, linter API with
> squiggles + gutter dots, headless `CodeEditor.highlight()`, `isClean()`/`markClean()`,
> `optionChange`/`overwriteToggle` events, highlight-length cap). Phase 3 remains an
> explicit decision gate; Phase 4 (diff view, lazy language packs) is still open.

### Phase 1 — API parity quick wins (no architecture change, S–M each)
Adopt CM5 *concepts* that fit the textarea model:

1. **Change-object events** — synthesize `{from, to, text, removed, origin}` from
   value snapshots (common-prefix/suffix diff) on every input; emit
   `change(editor, changeObj)` and batched `changes`. Keep today's value-only
   callback compatible (extra arg). `origin`: `"input" | "setValue" | "undo" | "redo" | "paste"…`
   (today many ops are indistinguishable — this makes `beforeChange` filtering possible).
2. **`beforeChange` hook** — same diff, fired *before* applying via `setRangeText`
   where the edit is ours (palette/format/auto-close paths); for raw typing,
   implement *reject* by restoring previous value+selection when handler cancels.
   (CM5 mutates the change; MZ can support cancel + full-replace transform.)
3. **`editor.operation(fn)`** — suppress renders/events inside `fn`, flush once;
   one selection restore at the end. Pairs naturally with (1).
4. **Gutter interaction** — `gutterClick` event `(editor, lineNumber, gutterId)`;
   **gutter markers** API `setGutterMarker(line, id, className|element)` for
   breakpoints/diagnostics; gutter is already per-line divs.
5. **Text markers + bookmarks** — `markText(from, to, {className})` rendered as
   extra classes in the overlay pass, with positions tracked through edits
   (adjust on each change object); `setBookmark(line, ch)` returning a handle
   with `find()`. Foundation for Phase-2 lint squiggles.
6. **`extraKeys` option** — `{"Ctrl-Alt-R": (ed)=>…, "Shift-Ctrl-F": "formatDocument"}`:
   generalize palette shortcut bindings into a real keymap layer (command registry
   by name — adopt CM5's ~57-command naming where sensible: MZ palette already
   has ~15; add `goLineLeft/Right`, `delWordBefore/After`, `transposeChars`,
   `killLine`, `openLine`, `toggleOverwrite`… as commands).
7. **Display niceties (CSS-cheap, like CM5 addons)**: `placeholder` option,
   `rulers: [80]` vertical guides, `trailingWhitespace: true` highlight,
   `activeLine` gutter class. Ship 3–4 extra themes (cobalt/one-dark-ish palettes
   via existing CSS variables).
8. **SearchCursor API** — expose the existing engine as
   `editor.getSearchCursor(query, from, opts)` with `findNext/findPrevious/from/to`
   (pure logic → `src/mozhi/search.mz` mirror).

### Phase 2 — renderer & diagnostics (M effort)
9. **Mixed-mode tokenizing** — HTML tokenizer gains region awareness: `<style>`
   bodies tokenized by CSS, `<script>` by JS (the `htmlmixed` idea, minus the
   stream-parser machinery). Also `registerLanguage` spec objects:
   `registerLanguage("text/html", fn)` MIME + alias resolution, mirroring
   `resolveMode`.
10. **Lint hook API** — `editor.registerLinter(fn)` where
    `fn(code, lang) → [{from,to,message,severity}]` (debounced, like preview);
    render squiggle spans in overlay + gutter markers (uses Phase-1.4/1.5);
    `clearLints()`. Ship a JSON linter (position-tracked) as proof.
11. **Headless highlighting** — public `CodeEditor.highlight(code, language)`
    returning escaped HTML (promotes internals; the `runmode` idea) — handy for
    docs/blogs, zero editor changes.
12. **History surface** — `isClean()`/`markClean()` via value checkpoints,
    `undoDepth` documented as *native* (≈browser-managed), `origin` on events
    (from Phase 1.1). No fake history tree.
13. **Huge-line guard** — `maxHighlightLength`-style cap: skip tokenizing lines
    over N chars (render plain) to kill the classic textarea-overlay freeze.

### Phase 3 — architectural fork (L effort, only if product goals change)
Replace textarea input with a div/contenteditable model (CM5's
`ContentEditableInput` lesson) to unlock: **true multi-cursor + rectangular
selection, code folding, line widgets, viewport rendering** for 100k-line files.
Costs: hand-written history (change-object tree), IME/selection edge cases,
mobile regressions risk, ~2–3× code size. **Decision gate:** only if MZ's goal
becomes "full IDE component" rather than "lightweight embeddable editor".
Documented here so the trade-off is explicit, not accidental.

### Phase 4 — ecosystem (M effort, optional)
14. **Compare/diff view** — side-by-side or inline diff using two instances (or
    read-only panes) + an LCS diff in Mozhi core over lines (the `merge` addon
    idea, drastically smaller).
15. **Lazy language packs** — split tokenizers so pages load
    `dist/languages/mozhi.js` on demand (CM5 `loadmode` idea), keeping the core
    file lean as languages grow.

### Explicitly NOT adopting
- **Vim/Emacs keymaps** (232 KB + 16 KB of modal machinery — antithetical to the
  product), **Tern server intelligence** (our autocomplete covers the embed use
  case), **CM5's DOM-measurement engine** (only relevant with viewport rendering),
  and **any CM5 source code** (MIT allows it, but MZ stays Mozhi-first original code).

---

## 7. Recommended order & budgets

| Step | Value | Effort | Size risk |
|---|---|---|---|
| 1.1 change objects + origins | unlocks 1.2, 2.10 | S | ~+1 KB |
| 1.3 `operation()` | correctness for API users | S | ~0 |
| 1.4 gutter markers/click | breakpoints, diagnostics UI | S | ~+1 KB |
| 1.5 markers/bookmarks | platform for lint/find highlights | M | ~+2 KB |
| 1.2 `beforeChange` | power-user filtering | M | ~+1 KB |
| 1.6 `extraKeys` + more commands | CM5-style keymap parity | M | ~+2 KB |
| 2.9 mixed-mode HTML | playground/docs code looks right | M | ~+2 KB |
| 2.10 linters | dev-tool credibility | M | ~+2 KB |
| 2.11/2.13 highlight API + line cap | robustness | S | ~+0.5 KB |
| 1.7/1.8 themes, placeholder, rulers, searchCursor | polish | S | CSS + ~1 KB |
| 3.x input-model rewrite | multi-cursor/folding/viewport | **L** | **+30–60 KB+** |

Hard budget: **minified JS ≤ 90 KB** through Phase 2 (today 67 KB).

---

## Appendix — evidence base

- CM5 5.65.21 measured locally: `lib/codemirror.js` 402,055 B; `src/` 10,374 lines
  (model/display/input/line/edit/measurement/util + modes registry);
  122 `mode/` dirs; 56 addon files; `keymap/vim.js` 232,206 B;
  56 `option()` definitions; command registry in `src/edit/commands.js`
  (`selectAll`, `killLine`, `undo`, `goWordLeft`, `delGroupAfter`,
  `newlineAndIndent`, `toggleOverwrite`, …);
  events verified by grepping `signal(...)` call sites
  (`beforeChange` in `src/model/changes.js` is mutable/cancellable — change
  object passed by reference, `removed`/`text` arrays editable).
- MZ Editor state measured at `9ffe462`: dist sizes above; 17 options
  (`MZ_DEFAULTS`), languages html/css/javascript/mozhi/json, themes
  dark/light/contrast, events `change/cursorChange/ready/save`.
- GitHub repo extras (not in the npm tarball): `doc/manual.html` — the official
  API reference (217 KB, 337 anchors incl. 44 per-addon sections, matching the
  56 addon files analyzed above); `doc/internals.html` — Marijn Haverbeke's own
  design essay ("…hidden textarea, and let the browser believe that the user is
  typing into that… this DOM representation does not have to span the whole
  document"), corroborating §3.3–3.4 (the author himself warns it no longer
  fully matches the current code); `test/` — a browser-harness suite
  (`driver.js` + 16 files covering doc/multi-selection/modes/search/cursor,
  comment, scroll, and emacs/sublime keymaps — MZ's equivalent is `node --test`
  + jsdom, 51 tests); `demo/` example pages; `CHANGELOG.md` showing
  bug-fix-only releases (5.65.20 in 2025-08 → 5.65.21 in 2026-02), confirming
  the maintenance-mode assessment in §1. The 4 JS files that differ git↔npm
  (`mode/dtd`, `mode/gherkin`, `mode/stylus`, `src/line/line_data.js`) differ
  only in a comment URL (haverbeke.berlin ↔ github.com) — functionally identical.
- CM5 is MIT-licensed; this analysis re-implements *ideas and API shapes* only.
  Upstream note (CM5 README): *"CodeMirror 6 exists, and is more
  mobile-friendly, more accessible, better designed"* — if MZ ever does the
  Phase-3 rewrite, CM6's transaction/decoration concepts deserve their own
  analysis before starting.
