#!/usr/bin/env node
/*
 * Build dist/editor.js, dist/editor.min.js, dist/editor.css, dist/editor.min.css
 * from src/. No runtime dependencies. Minification uses terser when it is
 * installed (npm i -D terser); otherwise falls back to a conservative
 * comment-strip + indent-strip minifier that preserves line breaks (ASI-safe).
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(join(root, rel), "utf8");
const write = (rel, content) => {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
};

const VERSION = "1.0.0";
const JS_ORDER = [
  "src/js/renderer.js",
  "src/js/editor.js",
  "src/js/events.js",
  "src/js/preview.js",
  "src/js/api.js",
];
const CSS_ORDER = ["src/css/editor.css", "src/css/themes.css"];

const header =
  "/* MZ Editor v" + VERSION + " — reusable CDN code editor library.\n" +
  " * Source: https://github.com/crossberry-in/Mz-editor\n" +
  " * Mozhi-first core (src/mozhi/*.mz) with a JavaScript browser bridge (src/js/).\n" +
  " * Built by scripts/build.mjs — edit src/, not dist/. */\n";

function stripComments(code) {
  let out = "", i = 0, n = code.length;
  let state = "code"; // code | single | double | template | regex | regexclass
  let regexAllowed = true;
  while (i < n) {
    const c = code[i], d = code[i + 1] || "";
    if (state === "code") {
      if (c === "/" && d === "/") { while (i < n && code[i] !== "\n") i++; continue; }
      if (c === "/" && d === "*") { i += 2; while (i < n && !(code[i] === "*" && code[i + 1] === "/")) i++; i += 2; out += " "; continue; }
      if (c === "'") { state = "single"; out += c; i++; regexAllowed = false; continue; }
      if (c === '"') { state = "double"; out += c; i++; regexAllowed = false; continue; }
      if (c === "`") { state = "template"; out += c; i++; regexAllowed = false; continue; }
      if (c === "/" && regexAllowed) { state = "regex"; out += c; i++; continue; }
      out += c;
      if (/[A-Za-z0-9_$)\]]/.test(c)) regexAllowed = false;
      else if (!/\s/.test(c)) regexAllowed = true;
      i++;
      continue;
    }
    if (state === "single" || state === "double" || state === "template") {
      const end = state === "single" ? "'" : state === "double" ? '"' : "`";
      out += c;
      if (c === "\\") { out += code[i + 1] || ""; i += 2; continue; }
      if (c === end) state = "code";
      i++;
      continue;
    }
    if (state === "regex") {
      out += c;
      if (c === "\\") { out += code[i + 1] || ""; i += 2; continue; }
      if (c === "[") state = "regexclass";
      else if (c === "/") state = "code";
      i++;
      continue;
    }
    if (state === "regexclass") {
      out += c;
      if (c === "\\") { out += code[i + 1] || ""; i += 2; continue; }
      if (c === "]") state = "regex";
      i++;
      continue;
    }
  }
  return out;
}

function fallbackMinifyJs(code) {
  return stripComments(code)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .join("\n") + "\n";
}

async function minifyJs(code) {
  try {
    const terser = await import("terser");
    const min = terser.minify ? await terser.minify(code) : await terser.default.minify(code);
    if (min && min.code) return { code: min.code + "\n", minifier: "terser" };
  } catch {
    /* terser not installed — use the conservative fallback */
  }
  return { code: fallbackMinifyJs(code), minifier: "fallback (install terser for full minification)" };
}

function fallbackMinifyCss(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{}:;,>])\s*/g, "$1")
    .replace(/;}/g, "}")
    .trim() + "\n";
}

async function minifyCss(css) {
  try {
    const csso = await import("csso");
    const minify = csso.minify || (csso.default && csso.default.minify);
    if (minify) return { code: minify(css).css + "\n", minifier: "csso" };
  } catch { /* not installed */ }
  return { code: fallbackMinifyCss(css), minifier: "fallback" };
}

const jsBody = JS_ORDER.map(read).join("\n");
const bundle =
  header +
  "(function (global) { \"use strict\";\n" +
  jsBody +
  "\nif (typeof module !== \"undefined\" && module.exports) { module.exports = CodeEditor; }\n" +
  "})(typeof window !== \"undefined\" ? window : globalThis);\n";

const cssBody = CSS_ORDER.map(read).join("\n");

write("dist/editor.js", bundle);
const jsMin = await minifyJs(bundle);
write("dist/editor.min.js", jsMin.code);
write("dist/editor.css", "/* MZ Editor v" + VERSION + " — editor.css + themes.css (built by scripts/build.mjs) */\n" + cssBody);
const cssMin = await minifyCss(cssBody);
write("dist/editor.min.css", "/* MZ Editor v" + VERSION + " */\n" + cssMin.code);

/* Keep the GitHub Pages demo self-contained: docs/lib holds byte-identical
   copies of the minified dist build so docs/ works with no CDN dependency. */
write("docs/lib/editor.min.js", jsMin.code);
write("docs/lib/editor.min.css", "/* MZ Editor v" + VERSION + " */\n" + cssMin.code);

console.log("dist/editor.js       " + bundle.length + " bytes");
console.log("dist/editor.min.js   " + jsMin.code.length + " bytes (" + jsMin.minifier + ")");
console.log("dist/editor.css      " + cssBody.length + " bytes");
console.log("dist/editor.min.css  " + cssMin.code.length + " bytes (" + cssMin.minifier + ")");
