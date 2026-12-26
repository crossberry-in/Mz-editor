# Project Memory — standing rules

## Rule 1 (user, 2026-12-26): docs + push are part of every feature — no skipping

> "Git push and docs update any new future you create to auto update docs no skip memory this skil"

Whenever a new feature is created (or public behavior changes), in the **same change** — never as a follow-up, never skipped:

1. **Update the docs**
   - `docs/api.html` — every new option, method, event and shortcut.
   - `docs/usage.html` — how to use it (new section/examples when user-facing).
   - `README.md` — feature list + shortcut table.
   - `playground/index.html` / `docs/index.html` demos — expose the feature live when it makes sense.
2. **Enforce it in CI** — the test *"docs cover every public option and method"* in
   `tests/api.test.mjs` fails the build if a public option/method is undocumented.
   Keep its option/method lists current whenever the public API grows.
3. **Build + test** — `npm run build && npm test` must pass. The build also re-syncs
   `docs/lib/` from `dist/`, so the Pages demo never lags the library.
4. **Git push** — commit on the working branch and push. When merging to `main`,
   pushes touching `docs/**` auto-deploy the docs site via
   `.github/workflows/pages.yml` (https://crossberry-in.github.io/Mz-editor/).

## Why

The docs site is the public face of the project. A feature that ships without docs
is effectively undiscoverable — so docs are treated as part of the feature itself,
and CI guards against forgetting.
