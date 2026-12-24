const MAX_CODE_BYTES = 64 * 1024;

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}

function readBody(req) {
  if (req.body && typeof req.body === "object") return Promise.resolve(req.body);
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", chunk => {
      raw += chunk;
      if (Buffer.byteLength(raw) > MAX_CODE_BYTES + 4096) {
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
  catch (error) { return send(res, 400, { success: false, error: "invalid_request", message: error.message }); }

  const code = typeof input.code === "string" ? input.code : "";
  if (!code.trim()) return send(res, 400, { success: false, error: "code_required" });
  if (Buffer.byteLength(code, "utf8") > MAX_CODE_BYTES) return send(res, 413, { success: false, error: "code_too_large" });

  const runnerUrl = process.env.MZ_RUNNER_URL;
  const runnerToken = process.env.MZ_RUNNER_TOKEN;
  if (!runnerUrl || !runnerToken) {
    return send(res, 503, {
      success: false,
      error: "runner_not_configured",
      message: "The isolated Mozhi runner is not configured on this service yet. No code was executed."
    });
  }

  let endpoint;
  try {
    endpoint = new URL("/run", runnerUrl);
    if (endpoint.protocol !== "https:" && endpoint.hostname !== "localhost" && endpoint.hostname !== "127.0.0.1") {
      throw new Error("Runner URL must use HTTPS.");
    }
  } catch (error) {
    return send(res, 500, { success: false, error: "runner_configuration_invalid", message: error.message });
  }

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Authorization": `Bearer ${runnerToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ code, filename: "main.mz" }),
      signal: AbortSignal.timeout(20000)
    });
    const text = await response.text();
    let result;
    try { result = JSON.parse(text); }
    catch { result = { success: false, error: "runner_invalid_response", message: "Runner returned invalid JSON." }; }
    return send(res, response.status, result);
  } catch (error) {
    const timedOut = error.name === "TimeoutError" || error.name === "AbortError";
    return send(res, timedOut ? 504 : 502, {
      success: false,
      error: timedOut ? "runner_timeout" : "runner_unavailable",
      message: timedOut ? "Mozhi execution timed out." : "Could not connect to the isolated Mozhi runner."
    });
  }
}

module.exports = { handleRun };
