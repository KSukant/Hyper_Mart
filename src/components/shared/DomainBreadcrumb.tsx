"use client";

import React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { cn } from "@/lib/cn";

/** Breadcrumb that sits inside each department masthead (no separate bar). */
export function DomainBreadcrumb({
  domain,
  tone,
  className,
}: {
  domain: Department;
  tone: "onDark" | "onLight";
  className?: string;
}) {
  const palette = DOMAIN_COLOR_SETS[domain];
  const muted = tone === "onDark" ? "text-white/65 hover:text-white" : "text-neutral-500 hover:text-ink";
  const sep = tone === "onDark" ? "text-white/35" : "text-neutral-400";

  return (
    <nav
      aria-label="Breadcrumb"
      className={cn("flex items-center gap-1.5 whitespace-nowrap text-[11px] font-semibold", className)}
    >
      <Link href="/shop" className={cn("hit-target transition", muted)}>
        Home
      </Link>
      <ChevronRight className={cn("h-3 w-3 shrink-0", sep)} />
      <Link href="/shop#departments" className={cn("hit-target transition", muted)}>
        Departments
      </Link>
      <ChevronRight className={cn("h-3 w-3 shrink-0", sep)} />
      <span
        aria-current="page"
        className="font-extrabold"
        style={{ color: tone === "onDark" ? palette.tertiary : palette.primary }}
      >
        {palette.name}
      </span>
    </nav>
  );
}
