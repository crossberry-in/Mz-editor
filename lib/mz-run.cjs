"use strict";

const MAX_CODE_BYTES = 64 * 1024;
const MAX_OUTPUT_BYTES = 256 * 1024;
const TIMEOUT_MS = 15000;
const SANDBOX_TIMEOUT_MS = 30000;
const MAX_CONCURRENT_RUNS = 3;
const TEMPLATE = "mozhi-v3-18-1";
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

async function createSandbox() {
  if (!process.env.E2B_API_KEY) {
    const error = new Error("E2B_API_KEY is not configured.");
    error.code = "SANDBOX_NOT_CONFIGURED";
    throw error;
  }
  const { Sandbox } = await import("e2b");
  return Sandbox.create(TEMPLATE, {
    timeoutMs: SANDBOX_TIMEOUT_MS,
    cpuCount: 1,
    memoryMB: 512,
    allowInternetAccess: false,
    network: { allowPublicTraffic: false }
  });
}

async function execute(code, sandboxFactory = createSandbox) {
  let sandbox;
  const started = process.hrtime.bigint();
  try {
    sandbox = await sandboxFactory();
    await sandbox.files.write("/tmp/mz-editor-input.mz", code);
    const command = await sandbox.commands.run(
      "python3 /usr/local/bin/mz-sandbox-runner.py /tmp/mz-editor-input.mz",
      { timeoutMs: TIMEOUT_MS + 3000, cwd: "/tmp" }
    );
    let result;
    try { result = JSON.parse(command.stdout || ""); }
    catch { throw new Error("Sandbox returned an invalid execution response."); }
    if (typeof result.stdout !== "string" || typeof result.stderr !== "string") {
      throw new Error("Sandbox returned an incomplete execution response.");
    }
    const outputBytes = Buffer.byteLength(result.stdout) + Buffer.byteLength(result.stderr);
    if (outputBytes > MAX_OUTPUT_BYTES) {
      result.stdout = Buffer.from(result.stdout).subarray(0, MAX_OUTPUT_BYTES).toString("utf8");
      result.stderr = "";
      result.output_limited = true;
    }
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
    if (sandbox) {
      try { await sandbox.kill(); } catch {}
    }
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
    if (!res.headersSent && !res.destroyed) {
      return send(res, 400, { success: false, error: "invalid_request", message: error.message });
    }
    return;
  }
  const code = typeof input.code === "string" ? input.code : "";
  if (!code.trim()) return send(res, 400, { success: false, error: "code_required" });
  if (Buffer.byteLength(code, "utf8") > MAX_CODE_BYTES) return send(res, 413, { success: false, error: "code_too_large" });
  if (activeRuns >= MAX_CONCURRENT_RUNS) {
    return send(res, 429, { success: false, error: "runner_busy", message: "The playground is busy. Please retry shortly." });
  }

  activeRuns++;
  try {
    const result = await execute(code);
    return send(res, result.success ? 200 : 422, result);
  } catch (error) {
    const unavailable = error.code === "SANDBOX_NOT_CONFIGURED" || error.code === "ENOENT";
    return send(res, unavailable ? 503 : 502, {
      success: false,
      error: unavailable ? "sandbox_unavailable" : "sandbox_execution_failed",
      message: unavailable
        ? "The isolated Mozhi sandbox is not configured yet."
        : "The isolated Mozhi sandbox could not complete this execution."
    });
  } finally {
    activeRuns--;
  }
}

module.exports = { handleRun, execute };
