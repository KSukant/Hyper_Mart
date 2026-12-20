import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import "@fontsource-variable/inter";
import "@fontsource/plus-jakarta-sans/600.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "@fontsource/plus-jakarta-sans/800.css";
import "./globals.css";
import { router } from "./router";
import { initHmSync } from "@/store/hm";

initHmSync();

// Recover automatically once per route if a lazy-loaded JS chunk 404s after a deploy.
if (typeof window !== "undefined") {
  const reloadOnceForChunk = () => {
    const key = `hm:chunk-reload:${window.location.pathname}`;
    if (!window.sessionStorage.getItem(key)) {
      window.sessionStorage.setItem(key, "1");
      window.location.reload();
    }
  };
  window.addEventListener("vite:preloadError", (event) => {
    event.preventDefault();
    reloadOnceForChunk();
  });
  window.addEventListener("unhandledrejection", (event) => {
    const msg = String((event.reason as Error | undefined)?.message ?? event.reason ?? "");
    if (msg.includes("Failed to fetch dynamically imported module") || msg.includes("Importing a module script failed")) {
      reloadOnceForChunk();
    }
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>
);
