"use strict";

const MAX_CODE_BYTES = 64 * 1024;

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

async function handleRun(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return send(res, 405, { success: false, error: "method_not_allowed" });
  }

  let input;
  try { input = await readBody(req); }
  catch (error) {
    if (!res.headersSent && !res.destroyed) {
      return send(res, 400, {
        success: false,
        error: "invalid_request",
        message: error.message
      });
    }
    return;
  }

  const code = typeof input.code === "string" ? input.code : "";
  if (!code.trim()) return send(res, 400, { success: false, error: "code_required" });
  if (Buffer.byteLength(code, "utf8") > MAX_CODE_BYTES) {
    return send(res, 413, { success: false, error: "code_too_large" });
  }

  // Fail closed: this host has no verified isolation boundary for untrusted
  // Mozhi programs. Never execute user code in the API process/container.
  return send(res, 503, {
    success: false,
    error: "sandbox_unavailable",
    message: "Execution is temporarily disabled until an isolated Mozhi sandbox is available."
  });
}

module.exports = { handleRun };
