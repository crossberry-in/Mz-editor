const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { handleMzApi } = require("./lib/mz-api.cjs");
const { handleRun } = require("./lib/mz-run.cjs");

const port = Number(process.env.PORT || 3000);
const homePage = path.join(__dirname, "index.html");

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, "http://localhost").pathname;
  if (req.method === "GET" && pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ success: true, service: "mz-editor-api" }));
  }
  if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
    try {
      const html = fs.readFileSync(homePage);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" });
      return res.end(html);
    } catch {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end("Mz-editor homepage is unavailable.");
    }
  }
  if (pathname === "/api/mz/run") return handleRun(req, res);
  if (pathname.startsWith("/api/mz/")) return handleMzApi(req, res);
  res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify({ success: false, error: "not_found" }));
});

server.listen(port, "0.0.0.0", () => process.stdout.write(`Mz-editor API listening on port ${port}\\n`));
module.exports = server;
