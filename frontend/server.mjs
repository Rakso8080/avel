// Custom Next.js server: serves the app and proxies /api and /ws to the FastAPI backend.
// This keeps one public port in previews and lets WebSockets share the page origin.
import { createServer } from "node:http";
import next from "next";
import httpProxy from "http-proxy";

const dev = process.env.NODE_ENV !== "production";
const port = Number(process.env.PORT || 3000);
const hostname = process.env.HOSTNAME || "0.0.0.0";
const backend = process.env.BACKEND_URL || "http://127.0.0.1:8000";

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

await app.prepare();

const proxy = httpProxy.createProxyServer({ target: backend, ws: true, changeOrigin: true, xfwd: true });
proxy.on("error", (error, _req, res) => {
  if (res && typeof res.writeHead === "function" && !res.headersSent) {
    res.writeHead(502, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ detail: `Backend unavailable at ${backend}: ${error.message}` }));
  } else if (res && typeof res.destroy === "function") {
    res.destroy();
  }
});

const server = createServer((req, res) => {
  const url = req.url || "/";
  if (url.startsWith("/api") || url.startsWith("/ws")) {
    proxy.web(req, res, { target: backend });
    return;
  }
  handle(req, res);
});

server.on("upgrade", (req, socket, head) => {
  const url = req.url || "";
  if (url.startsWith("/ws")) {
    proxy.ws(req, socket, head, { target: backend });
  } else {
    socket.destroy();
  }
});

// Public tunnel and browser clients often drop sockets mid-request. Treat
// those resets as noise instead of crashing the shared server.
server.on("clientError", (err, socket) => {
  const code = err && err.code;
  if (code === "ECONNRESET" || code === "EPIPE" || code === "ECONNABORTED") return;
  if (socket && socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
});
process.on("uncaughtException", (err) => {
  const code = err && err.code;
  if (code === "ECONNRESET" || code === "EPIPE" || code === "ECONNABORTED") return;
  console.error("Fatal server error:", err);
  process.exit(1);
});

server.listen(port, hostname, () => {
  console.log(`Avel Trading Pannel web ready on http://${hostname}:${port} (backend ${backend}, ${dev ? "dev" : "production"})`);
});
