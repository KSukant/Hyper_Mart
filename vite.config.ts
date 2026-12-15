import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tsconfigPaths from "vite-tsconfig-paths";

// Shared timestamp baked into client builds at build time so clocks start consistent until mount.
const renderEpoch =
  process.env.VITE_RENDER_EPOCH || String(Math.floor(Date.now() / 60_000) * 60_000);
process.env.VITE_RENDER_EPOCH ||= renderEpoch;

const useBackendApi = process.env.VITE_DATA_SOURCE === "api";

export default defineConfig({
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
    // Activated automatically when VITE_DATA_SOURCE=api (FastAPI dev server on :8000)
    proxy: useBackendApi
      ? {
          "/api": {
            target: "http://localhost:8000",
            changeOrigin: true,
          },
        }
      : undefined,
  },
  preview: {
    port: 3000,
  },
});
