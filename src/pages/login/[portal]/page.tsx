import { Suspense } from "react";
import { useParams } from "react-router";
import { PORTALS, isStaffPortal } from "@/lib/staff";
import { PortalChooser, StaffLoginView } from "@/components/hub/StaffLoginView";
import { GateLoading } from "@/components/hub/StaffGate";

export default function StaffLoginPage() {
  const { portal = "" } = useParams<{ portal: string }>();
  const title = isStaffPortal(portal) ? `${PORTALS[portal].label} sign in | HyperMart` : "Choose your portal | HyperMart";

  if (!isStaffPortal(portal)) {
    return (
      <>
        <title>{title}</title>
        <PortalChooser unknown={portal} />
      </>
    );
  }

  return (
    <>
      <title>{title}</title>
      <Suspense fallback={<GateLoading />}>
        <StaffLoginView portal={portal} />
      </Suspense>
    </>
  );
}
