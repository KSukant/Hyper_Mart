import React from 'react';
import { PortalShell } from '@/components/portal/PortalShell';
import { PortalGate } from '@/components/hub/PortalGate';

export const metadata = {
  title: 'HyperMart Operations Portal • Support, Finance & Governance',
  description: 'Enterprise Operations Hub for HyperMart Customer Support, Financial Reconciliation, and Governance Audits.',
};

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  return (
    <PortalGate>
      <PortalShell>{children}</PortalShell>
    </PortalGate>
  );
}
