"use client";

/** Returns the live sticky header height from the <header> element or `--header-h` CSS variable. */
export function getStickyHeaderHeight(): number {
  if (typeof window === "undefined") return 72;
  const headerEl = document.querySelector("header");
  const liveH = headerEl?.getBoundingClientRect().height;
  if (liveH && liveH > 0) return Math.round(liveH);
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--header-h").trim();
  const parsed = Number.parseFloat(raw);
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  return window.innerWidth >= 1024 ? 72 : 56;
}

/** Smoothly scrolls the window to an element by ID, compensating for the sticky navbar height. */
export function scrollToSectionId(id: string, extraGap = 16): boolean {
  if (typeof window === "undefined") return false;
  const el = document.getElementById(id);
  if (!el) return false;

  if (id === "home" || id === "overview") {
    window.scrollTo({ top: 0, behavior: "smooth" });
    return true;
  }

  if (id === "footer") {
    const bottom = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    window.scrollTo({ top: bottom, behavior: "smooth" });
    return true;
  }

  const headerOffset = getStickyHeaderHeight() + extraGap;
  const targetTop = Math.max(0, el.getBoundingClientRect().top + window.scrollY - headerOffset);
  window.scrollTo({ top: targetTop, behavior: "smooth" });
  return true;
}
