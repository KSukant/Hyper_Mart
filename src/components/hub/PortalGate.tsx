"use client";
import type { ReactNode } from "react";
import { usePortalContextStore } from "@/store/portalContextStore";
import { StaffGate } from "./StaffGate";

/**
 * /portal serves Support, Finance and Operations. A few pages (team reports, audit
 * history) belong to all three; for those, prefer the portal the user was last in.
 */
export function PortalGate({ children }: { children: ReactNode }) {
  const active = usePortalContextStore((s) => s.activePortal);
  return <StaffGate prefer={active}>{children}</StaffGate>;
}
