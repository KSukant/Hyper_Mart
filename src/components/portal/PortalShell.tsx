'use client';

import React, { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { PortalSidebar } from './PortalSidebar';
import { PortalTopbar } from './PortalTopbar';
import { EvidenceLightbox } from './EvidenceLightbox';
import { ConfirmationModal } from './ConfirmationModal';
import { ToastContainer } from './ToastContainer';
import { StaffGate } from '@/components/hub/StaffGate';
import { isSharedPortalRoute, resolveRoutePortal } from '@/services/portalGuard';
import { usePortalContextStore } from '@/store/portalContextStore';
import type { EnterprisePortal } from '@/types/security';

const LAST_PORTAL_KEY = 'hm-enterprise-portal';

interface PortalShellProps {
  children: React.ReactNode;
}


export const PortalShell: React.FC<PortalShellProps> = ({ children }) => {
  const pathname = usePathname();
  const { activePortal, setPortalContext } = usePortalContextStore();

  // Every enterprise page belongs to exactly one portal, so the address decides which
  // sign-in it needs. Shared pages (the audit history) keep the portal last worked in.
  const [portal, setPortal] = useState<EnterprisePortal | null>(null);
  useEffect(() => {
    let p: EnterprisePortal;
    if (isSharedPortalRoute(pathname)) {
      const saved = window.sessionStorage.getItem(LAST_PORTAL_KEY);
      p = saved === 'support' || saved === 'finance' || saved === 'operations' ? saved : 'operations';
    } else {
      p = resolveRoutePortal(pathname);
      window.sessionStorage.setItem(LAST_PORTAL_KEY, p);
    }
    setPortal(p);
    setPortalContext(p);
  }, [pathname, setPortalContext]);

  if (!portal || portal !== activePortal) return <div className="min-h-screen bg-[#F7F8F7]" aria-busy="true" />;

  return (
    <StaffGate portal={portal}>
    <div className="flex h-screen w-full overflow-hidden bg-[#F7F8F7] font-sans text-gray-900 antialiased">
      {/* 1. Left Fixed Deep Forest Green Sidebar (310px) */}
      <PortalSidebar />

      {/* 2. Main Content Canvas */}
      <div className="flex-1 flex flex-col h-screen min-w-0 overflow-hidden">
        {/* Persistent Topbar */}
        <PortalTopbar />

        {/* Scrollable Work Area */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-6 lg:px-8 py-6 custom-scrollbar">
          <div className="max-w-[1600px] mx-auto space-y-6">
            {children}
          </div>
        </main>
      </div>

      {/* Global Modals & Notifications */}
      <EvidenceLightbox />
      <ConfirmationModal />
      <ToastContainer />
    </div>
    </StaffGate>
  );
};
