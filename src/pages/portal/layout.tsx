import { Outlet } from "react-router";
import { PortalShell } from "@/components/portal/PortalShell";
import { PortalGate } from "@/components/hub/PortalGate";

export default function PortalLayout() {
  return (
    <PortalGate>
      <title>HyperMart Operations Portal • Support, Finance & Governance</title>
      <meta
        name="description"
        content="Enterprise Operations Hub for HyperMart Customer Support, Financial Reconciliation, and Governance Audits."
      />
      <PortalShell>
        <Outlet />
      </PortalShell>
    </PortalGate>
  );
}
