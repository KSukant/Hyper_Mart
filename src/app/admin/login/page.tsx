import { redirect } from "next/navigation";
import { isStaffPortal } from "@/lib/staff";

/** Old admin sign-in URL. Staff sign-in now lives at /login/[portal]. */
export default async function AdminLoginRedirect({ searchParams }: { searchParams: Promise<{ portal?: string; next?: string }> }) {
  const { portal, next } = await searchParams;
  const target = portal && isStaffPortal(portal) ? portal : "admin";
  redirect(`/login/${target}${next ? `?next=${encodeURIComponent(next)}` : ""}`);
}
