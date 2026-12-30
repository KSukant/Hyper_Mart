import path from "node:path";
import { defineConfig, loadEnv, type ConfigEnv, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";
import tsconfigPaths from "vite-tsconfig-paths";

// Shared timestamp baked into client builds at build time so clocks start consistent until mount.
const renderEpoch =
  process.env.VITE_RENDER_EPOCH || String(Math.floor(Date.now() / 60_000) * 60_000);
process.env.VITE_RENDER_EPOCH ||= renderEpoch;

// VITE_DEV_PAYMENT_SIM swaps the real Razorpay popup for "simulate payment" buttons. It exists only for
// local development and for the browser tests, which build with `vite build --mode e2e`. Any other
// build (the normal production build above all) must never contain it, so it fails here instead.
function assertNoPaymentSimInBuild({ command, mode }: ConfigEnv): void {
  if (command !== "build" || mode === "e2e") return;
  const raw = loadEnv(mode, process.cwd(), "VITE_").VITE_DEV_PAYMENT_SIM ?? "";
  const value = raw.trim().toLowerCase();
  if (value !== "" && value !== "false" && value !== "0") {
    throw new Error(
      `VITE_DEV_PAYMENT_SIM=${raw} is set for a "${mode}" build. The dev payment simulator must never ` +
        "ship: unset it (also check the .env files). The browser tests build with `--mode e2e` instead.",
    );
  }
  const fakeTryon = (loadEnv(mode, process.cwd(), "VITE_").VITE_E2E_TRYON_FAKE_LANDMARKS ?? "")
    .trim()
    .toLowerCase();
  if (fakeTryon !== "" && fakeTryon !== "false" && fakeTryon !== "0") {
    throw new Error(
      `VITE_E2E_TRYON_FAKE_LANDMARKS=${fakeTryon} is set for a "${mode}" build. Use \`--mode e2e\` only.`,
    );
  }
}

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

export default defineConfig((env) => {
  assertNoPaymentSimInBuild(env);
  return {
    plugins: [react(), tsconfigPaths()],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    define: {
      "import.meta.env.VITE_RENDER_EPOCH": JSON.stringify(renderEpoch),
    },
    server: {
      port: 3000,
      // Proxy /api to FastAPI dev server on :8000
      proxy: apiProxy,
    },
    preview: {
      port: 3000,
      strictPort: true,
      proxy: apiProxy,
    },
  };
});
