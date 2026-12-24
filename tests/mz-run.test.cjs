"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { handleRun } = require("../lib/mz-run.cjs");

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

test("valid source fails closed while an isolated sandbox is unavailable", async () => {
  const res = response();
  await handleRun(request("POST", { code: 'echo("hello")' }), res);
  assert.equal(res.statusCode, 503);
  assert.equal(JSON.parse(res.body).error, "sandbox_unavailable");
});
