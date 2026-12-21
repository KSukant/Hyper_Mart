import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const DIST_DIR = path.resolve(process.cwd(), "dist");
const PORT = 3000;
const API_HOST = "127.0.0.1";
const API_PORT = 8000;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ico": "image/x-icon",
};

const server = http.createServer((req, res) => {
  req.on("error", () => {});
  res.on("error", () => {});
  const urlPath = (req.url || "/").split("?")[0];

  if (urlPath.startsWith("/api")) {
    const proxyReq = http.request(
      {
        hostname: API_HOST,
        port: API_PORT,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, host: `${API_HOST}:${API_PORT}` },
      },
      (proxyRes) => {
        proxyRes.on("error", () => {});
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.pipe(res);
        res.on("close", () => {
          if (!proxyRes.destroyed) proxyRes.destroy();
        });
      }
    );
    proxyReq.on("error", (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "application/json" });
      }
      if (!res.writableEnded) res.end(JSON.stringify({ ok: false, error: err.message }));
    });
    req.pipe(proxyReq);
    return;
  }

  let filePath = path.join(DIST_DIR, decodeURIComponent(urlPath === "/" ? "index.html" : urlPath));
  if (!filePath.startsWith(DIST_DIR)) filePath = path.join(DIST_DIR, "index.html");
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, "index.html");
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
  const stream = fs.createReadStream(filePath);
  stream.on("error", () => {
    if (!res.writableEnded) res.end();
  });
  stream.pipe(res);
});

process.on("uncaughtException", (err) => {
  console.error("e2e-preview uncaughtException:", err);
});
process.on("unhandledRejection", (err) => {
  console.error("e2e-preview unhandledRejection:", err);
});

server.on("clientError", (_err, socket) => {
  if (socket.writable) socket.destroy();
});

server.listen(PORT, "localhost", () => {
  console.log(`e2e-preview listening on http://localhost:${PORT}`);
});
