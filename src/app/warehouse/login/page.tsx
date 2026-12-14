"use client";

import React from "react";
import Link from "next/link";
import {
  Boxes,
  ShieldCheck,
  ArrowRight,
  Package,
  Shield,
  ClipboardCheck,
  BarChart3,
  Truck,
  Crown,
} from "lucide-react";
import { WAREHOUSE_ROLE_AUTH, WAREHOUSE_ROLE_SLUGS, type WarehouseLoginSlug } from "@/lib/warehouseAuth";
import { Logo } from "@/components/layout/Logo";
import { useWarehouseStore } from "@/store/warehouseStore";
import { cn } from "@/lib/cn";

const ROLE_ICONS: Record<WarehouseLoginSlug, React.ComponentType<{ className?: string }>> = {
  manager: Crown,
  picker: Package,
  packer: Boxes,
  "quality-checker": Shield,
  "inventory-officer": BarChart3,
  courier: Truck,
};

export default function WarehouseLoginHubPage() {
  const { availableUsers } = useWarehouseStore();

  return (
    <div className="min-h-screen bg-[#F5F7F6] text-[#17231E] flex flex-col justify-between font-sans">
      <header className="px-4 sm:px-8 py-3 flex items-center justify-between border-b border-[#E1E8E3] bg-white">
        <Logo href="/" size="sm" variant="compact" subtitle="WMS" />

        <div className="flex items-center gap-2 text-xs font-semibold text-gray-500">
          <ShieldCheck className="w-4 h-4 text-[#087A4A]" />
          <span>Separate Role Login Terminals</span>
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center p-4 sm:p-8">
        <div className="max-w-5xl w-full space-y-6">
          <div className="text-center max-w-2xl mx-auto space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#EAF7EF] border border-[#C5F0DA] px-3 py-1 text-[11px] font-black uppercase tracking-wider text-[#087A4A]">
              <ClipboardCheck className="w-3.5 h-3.5" />
              Warehouse Access Control
            </span>
            <h1 className="font-display font-black text-2xl sm:text-4xl text-[#17231E] tracking-tight">
              Select Your Warehouse Role Login
            </h1>
            <p className="text-xs sm:text-sm text-gray-600">
              Each warehouse floor and supervisor function operates on an isolated login terminal with role-verified Employee IDs.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {WAREHOUSE_ROLE_SLUGS.map((slug) => {
              const meta = WAREHOUSE_ROLE_AUTH[slug];
              const Icon = ROLE_ICONS[slug];
              const staffCount = availableUsers.filter((u) => meta.allowedRoles.includes(u.role)).length;
              const sampleUser = availableUsers.find((u) => u.id === meta.defaultUserId);

              return (
                <Link
                  key={slug}
                  href={`/warehouse/login/${slug}`}
                  className="group rounded-2xl bg-white border border-[#E1E8E3] hover:border-[#087A4A]/60 hover:shadow-lg transition-all p-5 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className={cn("w-11 h-11 rounded-2xl flex items-center justify-center text-white shadow-xs", meta.accentBg)}>
                        <Icon className="w-5 h-5" />
                      </span>
                      <span className="rounded-full bg-[#F5F7F6] border border-[#E1E8E3] px-2.5 py-0.5 text-[10px] font-bold text-gray-600">
                        {staffCount} Staff {staffCount === 1 ? "ID" : "IDs"}
                      </span>
                    </div>

                    <div>
                      <h2 className="font-display font-black text-lg text-[#17231E] group-hover:text-[#087A4A] transition">
                        {meta.shortLabel}
                      </h2>
                      <p className="text-xs text-gray-600 mt-1 leading-relaxed">
                        {meta.description}
                      </p>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-gray-100 flex items-center justify-between text-xs">
                    <span className="font-mono text-[11px] font-bold text-gray-500">
                      {sampleUser ? `${sampleUser.employeeBadge}` : "Terminal Login"}
                    </span>
                    <span className="inline-flex items-center gap-1 font-extrabold text-[#087A4A] group-hover:translate-x-0.5 transition-transform">
                      <span>Open Login</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </main>

      <footer className="p-4 text-center text-xs text-gray-400 border-t border-[#E1E8E3] bg-white">
        HyperMart Operations Platform • Warehouse Management &amp; Floor Terminals
      </footer>
    </div>
  );
}
