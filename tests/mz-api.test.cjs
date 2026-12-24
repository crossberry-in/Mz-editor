const test = require("node:test");
const assert = require("node:assert/strict");
const { handleMzApi, buildMessages } = require("../api/mz/_handler.cjs");

function response() {
  return {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(value) { this.body = value; },
    get status() { return this.statusCode; }
  };
}

test("rejects methods other than POST", async () => {
  const res = response();
  await handleMzApi({ method: "GET", headers: {}, query: {}, url: "/api/mz/generate" }, res);
  assert.equal(res.status, 405);
  assert.equal(JSON.parse(res.body).error, "method_not_allowed");
});

test("rejects unknown actions", async () => {
  const res = response();
  await handleMzApi({ method: "POST", headers: {}, query: { action: "delete" }, body: {} }, res);
  assert.equal(res.status, 404);
});

test("requires a prompt for generation", async () => {
  const res = response();
  await handleMzApi({ method: "POST", headers: {}, query: { action: "generate" }, body: {} }, res);
  assert.equal(res.status, 400);
  assert.equal(JSON.parse(res.body).error, "prompt_required");
});

test("does not claim validation without a compiler", async () => {
  const res = response();
  await handleMzApi({ method: "POST", headers: {}, query: { action: "validate" }, body: { code: "print(1)" } }, res);
  assert.equal(res.status, 501);
  assert.equal(JSON.parse(res.body).error, "compiler_not_configured");
});

test("builds a Mozhi-specific generation instruction", () => {
  const messages = buildMessages("generate", { prompt: "hello" });
  assert.match(messages[0].content, /Mozhi/);
  assert.match(messages[1].content, /hello/);
});
