const http = require("node:http");
const { handleMzApi } = require("./lib/mz-api.cjs");

const port = Number(process.env.PORT || 3000);

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  if (req.method === "GET" && pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ success: true, service: "mz-editor-api" }));
  }
  if (pathname.startsWith("/api/mz/")) {
    return handleMzApi(req, res);
  }
  res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ success: false, error: "not_found" }));
});

server.listen(port, "0.0.0.0", () => {
  process.stdout.write(`Mz-editor API listening on port ${port}\n`);
});

module.exports = server;
