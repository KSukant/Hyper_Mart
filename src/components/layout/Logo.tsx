import React from "react";
import { Link } from "react-router";
import { cn } from "@/lib/cn";

export interface LogoProps {
  light?: boolean;
  size?: "sm" | "md" | "lg";
  variant?: "horizontal" | "compact" | "stacked" | "mark";
  href?: string | null;
  subtitle?: string;
  className?: string;
}

/** Intrinsic pixel sizes of the logo files, so the browser reserves space before they load. */
const LOGO_SIZE: Record<string, [number, number]> = {
  "/logo/hypermart-mark-sm.webp": [128, 128],
  "/logo/hypermart-logo-sm.webp": [187, 160],
  "/logo/hypermart-compact-sm.webp": [524, 112],
  "/logo/hypermart-horizontal-sm.webp": [433, 112],
};

const HEIGHT_PX: Record<NonNullable<LogoProps["size"]>, number> = {
  sm: 30,
  md: 40,
  lg: 52,
};

/**
 * Unified HyperMart brand lockup backed by extracted artwork assets in /public/logo/.
 * Renders seamless horizontal/stacked/compact lockups on light surfaces and a
 * crisp white-badged emblem + white/orange wordmark on dark surfaces.
 */
export function Logo({
  light = false,
  size = "md",
  variant,
  href = "/shop",
  subtitle,
  className,
}: LogoProps) {
  const h = HEIGHT_PX[size];
  const resolvedVariant = variant ?? (size === "sm" ? "compact" : "horizontal");

  let content: React.ReactNode;

  if (light) {
    const boxSize = resolvedVariant === "mark" ? h : Math.round(h * 0.92);
    content = (
      <span className={cn("inline-flex items-center gap-2.5", className)}>
        <span
          className="grid shrink-0 place-items-center rounded-xl bg-white p-1 shadow-xs"
          style={{ width: boxSize, height: boxSize }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo/hypermart-mark-sm.webp"
            alt="HyperMart"
            width={128}
            height={128}
            decoding="async"
            className="h-full w-full object-contain"
          />
        </span>
        {resolvedVariant !== "mark" && (
          <span className="flex flex-col leading-none">
            <span
              className="font-display font-black tracking-tight text-white"
              style={{ fontSize: Math.round(h * 0.48) }}
            >
              Hyper<span className="text-[#FF7D1A]">Mart</span>
            </span>
            {subtitle ? (
              <span className="mt-1 text-[10px] font-bold tracking-wide text-white/75">
                {subtitle}
              </span>
            ) : resolvedVariant === "stacked" || size === "lg" ? (
              <span className="mt-1 text-[8px] font-extrabold uppercase tracking-[0.14em] text-white/75">
                Everything you need, all in one place
              </span>
            ) : null}
          </span>
        )}
      </span>
    );
  } else {
    const src =
      resolvedVariant === "mark"
        ? "/logo/hypermart-mark-sm.webp"
        : resolvedVariant === "stacked"
        ? "/logo/hypermart-logo-sm.webp"
        : resolvedVariant === "compact"
        ? "/logo/hypermart-compact-sm.webp"
        : "/logo/hypermart-horizontal-sm.webp";

    content = (
      <span className={cn("inline-flex items-center gap-2.5", className)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt="HyperMart — Everything you need, all in one place"
          width={LOGO_SIZE[src][0]}
          height={LOGO_SIZE[src][1]}
          decoding="async"
          style={{ height: resolvedVariant === "stacked" ? Math.round(h * 1.45) : h }}
          className="w-auto object-contain select-none"
        />
        {subtitle && (
          <span className="hidden sm:inline-block border-l border-neutral-200 pl-2.5 text-xs font-extrabold tracking-tight text-[#153257]">
            {subtitle}
          </span>
        )}
      </span>
    );
  }

  if (href === null) {
    return <span className="inline-flex shrink-0 items-center">{content}</span>;
  }

  return (
    <Link to={href} aria-label="HyperMart home" className="inline-flex shrink-0 items-center">
      {content}
    </Link>
  );
}
