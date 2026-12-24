"use strict";
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const execFileAsync = promisify(execFile);
const VERSION = "3.18.1";
const REPOSITORY = "crossberry-in/mozhi-doc";
const ASSETS = {
  x64: "mozhi-interpreter-linux-x86_64",
  arm64: "mozhi-interpreter-linux-arm64"
};
const destination = path.join(__dirname, "..", "vendor", "mozhi-interpreter");

async function getJson(url) {
  const response = await fetch(url, {
    headers: { "Accept": "application/vnd.github+json", "User-Agent": "mz-editor-runtime-installer" },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error("GitHub metadata request failed: HTTP " + response.status);
  return response.json();
}

async function main() {
  if (process.platform !== "linux") throw new Error("The hosted Mozhi runner currently supports Linux only.");
  const assetName = ASSETS[process.arch];
  if (!assetName) throw new Error("Unsupported server architecture: " + process.arch);

  fs.mkdirSync(path.dirname(destination), { recursive: true });
  try {
    const installed = await execFileAsync(destination, ["--version"], { timeout: 10000, maxBuffer: 1024 * 1024 });
    if (((installed.stdout || "") + (installed.stderr || "")).includes(VERSION)) {
      process.stdout.write("Mozhi interpreter v" + VERSION + " is already installed.\\n");
      return;
    }
  } catch {}
  const release = await getJson("https://api.github.com/repos/" + REPOSITORY + "/releases/tags/v" + VERSION);
  const asset = (release.assets || []).find(item => item.name === assetName);
  if (!asset || !asset.browser_download_url) throw new Error("Pinned Mozhi v" + VERSION + " asset not found: " + assetName);

  const response = await fetch(asset.browser_download_url, {
    headers: { "User-Agent": "mz-editor-runtime-installer" },
    redirect: "follow",
    signal: AbortSignal.timeout(60000)
  });
  if (!response.ok) throw new Error("Mozhi binary download failed: HTTP " + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > 100 * 1024 * 1024) throw new Error("Downloaded Mozhi binary has an invalid size.");

  if (asset.digest && asset.digest.startsWith("sha256:")) {
    const actual = crypto.createHash("sha256").update(bytes).digest("hex");
    if (actual !== asset.digest.slice(7)) throw new Error("Mozhi binary SHA-256 verification failed.");
  }

  const temporary = destination + ".download-" + process.pid;
  fs.writeFileSync(temporary, bytes, { mode: 0o700, flag: "wx" });
  fs.chmodSync(temporary, 0o700);
  try {
    const result = await execFileAsync(temporary, ["--version"], { timeout: 10000, maxBuffer: 1024 * 1024 });
    const versionText = (result.stdout || "") + (result.stderr || "");
    if (!versionText.includes(VERSION)) throw new Error("Downloaded interpreter did not report the pinned version v" + VERSION + ".");
    fs.renameSync(temporary, destination);
  } catch (error) {
    try { fs.unlinkSync(temporary); } catch {}
    throw error;
  }
  process.stdout.write("Installed verified Mozhi interpreter v" + VERSION + " (" + process.arch + ").\n");
}

main().catch(error => {
  process.stderr.write("Mozhi runtime installation failed: " + error.message + "\n");
  process.exitCode = 1;
});
