"use client";

import React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { Department } from "@/types";
import { DOMAIN_COLOR_SETS } from "@/lib/domainThemes";
import { cn } from "@/lib/cn";

interface DomainBreadcrumbProps {
  domain: Department;
  tone?: "onDark" | "onLight";
  className?: string;
}

/** Home › Department, rendered inside each masthead. */
export function DomainBreadcrumb({ domain, tone = "onDark", className }: DomainBreadcrumbProps) {
  const palette = DOMAIN_COLOR_SETS[domain];
  const onDark = tone === "onDark";

  return (
    <nav aria-label="Breadcrumb" className={cn("text-xs font-semibold", className)}>
      <ol className="flex items-center gap-1 whitespace-nowrap">
        <li>
          <Link
            href="/shop"
            className={cn(
              "inline-flex min-h-9 items-center transition",
              onDark ? "text-white/70 hover:text-white" : "hover:underline"
            )}
            style={onDark ? undefined : { color: palette.secondary }}
          >
            Home
          </Link>
        </li>
        <li aria-hidden className={onDark ? "text-white/40" : "opacity-50"}>
          <ChevronRight className="h-3.5 w-3.5" />
        </li>
        <li
          aria-current="page"
          className="font-extrabold"
          style={{ color: onDark ? palette.tertiary : palette.primary }}
        >
          {palette.name}
        </li>
      </ol>
    </nav>
  );
}
