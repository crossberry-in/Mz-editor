"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn } = require("node:child_process");

const MAX_CODE_BYTES = 64 * 1024;
const MAX_OUTPUT_BYTES = 256 * 1024;
const TIMEOUT_MS = 15000;
const MAX_CONCURRENT_RUNS = 3;
let activeRuns = 0;

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", chunk => {
      raw += chunk.toString("utf8");
      if (Buffer.byteLength(raw, "utf8") > MAX_CODE_BYTES + 4096) {
        reject(new Error("Request body exceeds the size limit."));
        req.destroy();
      }
    });
    req.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : {}); }
      catch { reject(new Error("Request body must be valid JSON.")); }
    });
    req.on("error", reject);
  });
}

function terminate(child) {
  if (!child.pid) return;
  try { process.kill(-child.pid, "SIGKILL"); }
  catch { try { child.kill("SIGKILL"); } catch {} }
}

async function execute(code) {
  const runtimePath = path.join(__dirname, "..", "vendor", "mozhi-interpreter");
  await fs.promises.access(runtimePath, fs.constants.X_OK);
  const jobDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "mz-editor-job-"));
  const sourcePath = path.join(jobDir, "main.mz");
  await fs.promises.writeFile(sourcePath, code, { encoding: "utf8", mode: 0o600, flag: "wx" });

  const started = process.hrtime.bigint();
  try {
    const result = await new Promise((resolve, reject) => {
      const child = spawn(runtimePath, [sourcePath], {
        cwd: jobDir,
        env: {
          PATH: "/usr/bin:/bin",
          HOME: jobDir,
          TMPDIR: jobDir,
          LANG: "C.UTF-8",
          LC_ALL: "C.UTF-8"
        },
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
        shell: false
      });
      let stdout = "";
      let stderr = "";
      let outputBytes = 0;
      let timedOut = false;
      let outputLimited = false;
      const timer = setTimeout(() => {
        timedOut = true;
        terminate(child);
      }, TIMEOUT_MS);

      const collect = (target, chunk) => {
        outputBytes += chunk.length;
        if (outputBytes > MAX_OUTPUT_BYTES) {
          outputLimited = true;
          terminate(child);
          return target;
        }
        return target + chunk.toString("utf8");
      };
      child.stdout.on("data", chunk => { stdout = collect(stdout, chunk); });
      child.stderr.on("data", chunk => { stderr = collect(stderr, chunk); });
      child.once("error", error => {
        clearTimeout(timer);
        reject(error);
      });
      child.once("close", (exitCode, signal) => {
        clearTimeout(timer);
        resolve({
          stdout, stderr, exit_code: exitCode === null ? (signal ? 128 : 1) : exitCode,
          signal, timed_out: timedOut, output_limited: outputLimited
        });
      });
    });
    const durationMs = Number(process.hrtime.bigint() - started) / 1e6;
    return {
      success: result.exit_code === 0 && !result.timed_out && !result.output_limited,
      stdout: result.stdout,
      stderr: result.stderr,
      exit_code: result.exit_code,
      duration_ms: Math.round(durationMs * 100) / 100,
      ...(result.timed_out ? { error: "execution_timeout", message: "Mozhi execution exceeded the 15 second time limit." } : {}),
      ...(result.output_limited ? { error: "output_limit_exceeded", message: "Mozhi output exceeded the 256 KiB limit." } : {})
    };
  } finally {
    await fs.promises.rm(jobDir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
  }
}

async function handleRun(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, { success: false, error: "method_not_allowed" });
  }
  let input;
  try { input = await readBody(req); }
  catch (error) {
    if (!res.headersSent && !res.destroyed) return send(res, 400, { success: false, error: "invalid_request", message: error.message });
    return;
  }
  const code = typeof input.code === "string" ? input.code : "";
  if (!code.trim()) return send(res, 400, { success: false, error: "code_required" });
  if (Buffer.byteLength(code, "utf8") > MAX_CODE_BYTES) return send(res, 413, { success: false, error: "code_too_large" });
  if (activeRuns >= MAX_CONCURRENT_RUNS) return send(res, 429, { success: false, error: "runner_busy", message: "The playground is busy. Please retry shortly." });

  activeRuns++;
  try {
    const result = await execute(code);
    return send(res, result.success ? 200 : 422, result);
  } catch (error) {
    const missingRuntime = error.code === "ENOENT" || error.code === "EACCES";
    return send(res, missingRuntime ? 503 : 500, {
      success: false,
      error: missingRuntime ? "runtime_unavailable" : "execution_failed",
      message: missingRuntime ? "The pinned Mozhi runtime is not installed or executable on this service." : "Mozhi execution could not be completed."
    });
  } finally {
    activeRuns--;
  }
}

module.exports = { handleRun };
