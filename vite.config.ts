import path from "node:path";
import { defineConfig, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";
import tsconfigPaths from "vite-tsconfig-paths";

// Shared timestamp baked into client builds at build time so clocks start consistent until mount.
const renderEpoch =
  process.env.VITE_RENDER_EPOCH || String(Math.floor(Date.now() / 60_000) * 60_000);
process.env.VITE_RENDER_EPOCH ||= renderEpoch;

const apiProxy: Record<string, string | ProxyOptions> = {
  "/api": {
    target: "http://127.0.0.1:8000",
    changeOrigin: true,
    // A browser closing a live SSE stream resets the proxied socket; that must not stop the server.
    configure: (proxy) => {
      proxy.on("error", () => {});
      proxy.on("proxyReq", (proxyReq, req, res) => {
        req.on("error", () => {});
        proxyReq.on("error", () => {});
        res.on("error", () => {});
      });
      proxy.on("proxyRes", (proxyRes, req, res) => {
        req.on("error", () => {});
        proxyRes.on("error", () => {});
        res.on("error", () => {});
        res.on("close", () => {
          if (!proxyRes.destroyed) proxyRes.destroy();
        });
      });
    },
  },
};

export default defineConfig({
  plugins: [react(), tsconfigPaths()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  define: {
    "import.meta.env.VITE_RENDER_EPOCH": JSON.stringify(renderEpoch),
    "__HM_DATA_SOURCE__": JSON.stringify("api"),
  },
  server: {
    port: 3000,
    // Proxy /api to FastAPI dev server on :8000 (safe while VITE_DATA_SOURCE=local)
    proxy: apiProxy,
  },
  preview: {
    port: 3000,
    strictPort: true,
    proxy: apiProxy,
  },
});
