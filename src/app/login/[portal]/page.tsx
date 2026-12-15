import { Suspense } from "react";
import type { Metadata } from "next";
import { PORTALS, isStaffPortal } from "@/lib/staff";
import { PortalChooser, StaffLoginView } from "@/components/hub/StaffLoginView";
import { GateLoading } from "@/components/hub/StaffGate";

export async function generateMetadata({ params }: { params: Promise<{ portal: string }> }): Promise<Metadata> {
  const { portal } = await params;
  return { title: isStaffPortal(portal) ? `${PORTALS[portal].label} sign in` : "Choose your portal" };
}

export default async function StaffLoginPage({ params }: { params: Promise<{ portal: string }> }) {
  const { portal } = await params;
  if (!isStaffPortal(portal)) return <PortalChooser unknown={portal} />;
  return (
    <Suspense fallback={<GateLoading />}>
      <StaffLoginView portal={portal} />
    </Suspense>
  );
}
