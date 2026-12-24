"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { handleRun, execute } = require("../lib/mz-run.cjs");

function response() {
  return {
    headers: {}, statusCode: 0, body: "",
    setHeader(name, value) { this.headers[name] = value; },
    end(value = "") { this.body = value; },
    get headersSent() { return this.statusCode !== 0; },
    get destroyed() { return false; }
  };
}
function request(method, body) {
  const req = new EventEmitter();
  req.method = method;
  process.nextTick(() => {
    if (body !== undefined) req.emit("data", Buffer.from(JSON.stringify(body)));
    req.emit("end");
  });
  return req;
}

test("GET is rejected and advertises POST", async () => {
  const res = response();
  await handleRun(request("GET"), res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.Allow, "POST");
});

test("empty source is rejected", async () => {
  const res = response();
  await handleRun(request("POST", { code: "  " }), res);
  assert.equal(res.statusCode, 400);
  assert.equal(JSON.parse(res.body).error, "code_required");
});

test("source exceeding the byte limit is rejected", async () => {
  const res = response();
  await handleRun(request("POST", { code: "x".repeat(64 * 1024 + 1) }), res);
  assert.equal(res.statusCode, 413);
  assert.equal(JSON.parse(res.body).error, "code_too_large");
});

test("missing E2B key fails closed", async () => {
  const previous = process.env.E2B_API_KEY;
  delete process.env.E2B_API_KEY;
  try {
    const res = response();
    await handleRun(request("POST", { code: 'print("hello")' }), res);
    assert.equal(res.statusCode, 503);
    assert.equal(JSON.parse(res.body).error, "sandbox_unavailable");
  } finally {
    if (previous !== undefined) process.env.E2B_API_KEY = previous;
  }
});

test("valid source is uploaded and sandbox is always destroyed", async () => {
  let uploaded;
  let killed = false;
  const fakeSandbox = {
    files: { write: async (path, code) => { assert.equal(path, "/tmp/mz-editor-input.mz"); uploaded = code; } },
    commands: { run: async (cmd, opts) => {
      assert.equal(cmd, "python3 /usr/local/bin/mz-sandbox-runner.py /tmp/mz-editor-input.mz");
      assert.equal(opts.timeoutMs, 18000);
      return { stdout: JSON.stringify({ stdout: "hello\n", stderr: "", exit_code: 0, timed_out: false, output_limited: false }) };
    } },
    kill: async () => { killed = true; }
  };
  const result = await execute('print("hello")', async () => fakeSandbox);
  assert.equal(uploaded, 'print("hello")');
  assert.equal(result.success, true);
  assert.equal(result.stdout, "hello\n");
  assert.equal(killed, true);
});

test("sandbox is destroyed when execution fails", async () => {
  let killed = false;
  const fakeSandbox = {
    files: { write: async () => {} },
    commands: { run: async () => { throw new Error("sandbox failed"); } },
    kill: async () => { killed = true; }
  };
  await assert.rejects(() => execute("bad", async () => fakeSandbox));
  assert.equal(killed, true);
});
