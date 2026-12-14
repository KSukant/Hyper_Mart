"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Lock,
  Mail,
  Eye,
  EyeOff,
  ArrowRight,
  ShieldCheck,
  Building2,
  UserCheck,
  AlertCircle,
  ArrowLeft,
} from "lucide-react";
import { Logo } from "@/components/layout/Logo";
import { useWarehouseStore } from "@/store/warehouseStore";
import {
  WAREHOUSE_ROLE_AUTH,
  WAREHOUSE_ROLE_SLUGS,
  type WarehouseLoginSlug,
} from "@/lib/warehouseAuth";
import { cn } from "@/lib/cn";

interface WarehouseRoleLoginViewProps {
  roleSlug: WarehouseLoginSlug;
  /** When true, stays on the current URL after sign-in (used for inline shell gates). */
  inlineGate?: boolean;
}

export function WarehouseRoleLoginView({
  roleSlug,
  inlineGate = false,
}: WarehouseRoleLoginViewProps) {
  const router = useRouter();
  const meta = WAREHOUSE_ROLE_AUTH[roleSlug] ?? WAREHOUSE_ROLE_AUTH.manager;
  const { availableUsers, availableFacilities, activeFacility, loginAsUser } = useWarehouseStore();

  const eligibleUsers = availableUsers.filter((u) => meta.allowedRoles.includes(u.role));
  const defaultUser =
    eligibleUsers.find((u) => u.id === meta.defaultUserId) || eligibleUsers[0] || availableUsers[0];

  const [emailOrId, setEmailOrId] = useState(defaultUser.email);
  const [password, setPassword] = useState("123456");
  const [showPassword, setShowPassword] = useState(false);
  const [selectedFacility, setSelectedFacility] = useState(activeFacility?.id || "fac-kochi");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setEmailOrId(defaultUser.email);
    setError("");
  }, [roleSlug, defaultUser.email]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    const query = emailOrId.trim().toLowerCase();
    const matched = availableUsers.find(
      (u) => u.email.toLowerCase() === query || u.employeeBadge.toLowerCase() === query
    );

    if (!matched) {
      setError(`No warehouse staff found matching "${emailOrId}". Select a demo account on the left or enter a valid Employee ID.`);
      return;
    }

    if (!meta.allowedRoles.includes(matched.role)) {
      setError(
        `${matched.name} (${matched.employeeBadge}) is assigned as ${matched.roleLabel}, not ${meta.shortLabel}. Please use the ${matched.roleLabel} login page.`
      );
      return;
    }

    if (!password.trim()) {
      setError("Please enter your terminal password or PIN.");
      return;
    }

    setLoading(true);
    setTimeout(() => {
      loginAsUser(matched.id, selectedFacility);
      setLoading(false);
      if (!inlineGate) {
        router.push(meta.defaultRedirect);
      }
    }, 250);
  };

  const handleQuickSignIn = (userId: string) => {
    setError("");
    loginAsUser(userId, selectedFacility);
    if (!inlineGate) {
      router.push(meta.defaultRedirect);
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F7F6] text-[#17231E] flex flex-col justify-between font-sans">
      {/* Top Header */}
      <header className="px-4 sm:px-8 py-3 flex items-center justify-between border-b border-[#E1E8E3] bg-white">
        <div className="flex items-center gap-3">
          <Logo href="/" size="sm" variant="compact" subtitle="WMS" />
          <span className="hidden md:inline-block text-gray-300">|</span>
          <span className="hidden md:inline-block text-xs font-bold text-gray-600">
            {meta.title}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <Link
            href="/warehouse/login"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#087A4A] hover:underline"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All Role Logins
          </Link>
          <div className="hidden md:flex items-center gap-1.5 text-xs font-semibold text-gray-500">
            <ShieldCheck className="w-4 h-4 text-[#087A4A]" />
            <span>Role-Isolated Access</span>
          </div>
        </div>
      </header>

      {/* Main Card */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="max-w-4xl w-full bg-white rounded-3xl border border-[#E1E8E3] shadow-xl overflow-hidden grid grid-cols-1 md:grid-cols-2">
          {/* Left Role Info & Eligible Staff Quick Sign-In */}
          <div className={cn(meta.accentBg, "p-8 sm:p-10 text-white flex flex-col justify-between relative overflow-hidden")}>
            <div className="space-y-4 relative z-10">
              <span className={cn("inline-block px-3 py-1 rounded-full bg-white/10 text-[11px] font-black uppercase tracking-wider", meta.accentText)}>
                {meta.badgeText}
              </span>

              <h1 className="font-display font-black text-2xl sm:text-3xl text-white leading-tight">
                {meta.title}
              </h1>

              <p className="text-white/80 text-xs sm:text-sm leading-relaxed">
                {meta.description}
              </p>
            </div>

            {/* Role-Specific Authorized Accounts */}
            <div className="pt-6 mt-6 relative z-10 border-t border-white/15 space-y-3">
              <p className={cn("text-[11px] font-bold uppercase tracking-wider", meta.accentText)}>
                Authorized {meta.shortLabel} Staff (1-Click Sign In):
              </p>

              <div className="space-y-2">
                {eligibleUsers.map((u) => (
                  <div
                    key={u.id}
                    className="rounded-xl bg-white/10 border border-white/15 p-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">
                        {u.name} <span className="font-mono text-[10px] opacity-80">({u.employeeBadge})</span>
                      </p>
                      <p className="text-[11px] text-white/75 truncate">{u.email}</p>
                      <p className="text-[10px] text-white/60 truncate">{u.station}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleQuickSignIn(u.id)}
                      className="shrink-0 rounded-lg bg-[#C6F04A] hover:bg-[#b8e43b] px-3 py-1.5 text-[11px] font-black text-[#033129] transition cursor-pointer"
                    >
                      Sign In
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-5 mt-5 border-t border-white/15 relative z-10">
              <p className="text-[10px] font-bold uppercase tracking-wider text-white/65 mb-2">
                Switch Role Terminal:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {WAREHOUSE_ROLE_SLUGS.filter((s) => s !== meta.slug).map((slug) => (
                  <Link
                    key={slug}
                    href={`/warehouse/login/${slug}`}
                    className="rounded-lg bg-white/10 hover:bg-white/20 px-2.5 py-1 text-[11px] font-semibold text-white transition"
                  >
                    {WAREHOUSE_ROLE_AUTH[slug].shortLabel}
                  </Link>
                ))}
              </div>
            </div>
          </div>

          {/* Right Form Panel */}
          <div className="p-8 sm:p-10 flex flex-col justify-between space-y-6">
            <div className="space-y-5">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#087A4A]">
                  <UserCheck className="w-4 h-4" />
                  <span>{meta.shortLabel} Authentication</span>
                </div>
                <h2 className="text-xl font-display font-black text-[#17231E] mt-1">
                  Sign in to {meta.shortLabel} Workspace
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Only credentials authorized for <strong>{meta.shortLabel}</strong> are permitted here.
                </p>
              </div>

              {error && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 flex items-start gap-2 text-xs text-rose-800 font-medium">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-3.5">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                    Facility / DC Location
                  </label>
                  <div className="relative">
                    <Building2 className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <select
                      value={selectedFacility}
                      onChange={(e) => setSelectedFacility(e.target.value)}
                      className="w-full pl-9 pr-3 py-2.5 text-xs font-semibold bg-[#F5F7F6] border border-[#E1E8E3] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#087A4A]"
                    >
                      {availableFacilities.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.code} — {f.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                    Employee ID or Company Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      value={emailOrId}
                      onChange={(e) => setEmailOrId(e.target.value)}
                      placeholder={`e.g. ${defaultUser.employeeBadge} or ${defaultUser.email}`}
                      className="w-full pl-9 pr-3 py-2.5 text-xs font-semibold bg-[#F5F7F6] border border-[#E1E8E3] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#087A4A]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-1">
                    Terminal PIN / Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? "text" : "password"}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••"
                      className="w-full pl-9 pr-10 py-2.5 text-xs font-semibold bg-[#F5F7F6] border border-[#E1E8E3] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#087A4A]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-700 cursor-pointer"
                      aria-label={showPassword ? "Hide password" : "Show password"}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#087A4A] hover:bg-[#07563F] text-white font-bold text-xs transition flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {loading ? (
                    <span>Verifying {meta.shortLabel} Badge...</span>
                  ) : (
                    <>
                      <span>Sign In as {meta.shortLabel}</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            </div>

            <div className="pt-4 border-t border-gray-100 flex items-center justify-between text-[11px] text-gray-400">
              <span>Role Terminal: {meta.slug}</span>
              <span>Demo PIN: 123456</span>
            </div>
          </div>
        </div>
      </main>

      <footer className="p-4 text-center text-xs text-gray-400 border-t border-[#E1E8E3] bg-white">
        HyperMart Operations Platform • Warehouse Role Access Control • Internal Enterprise Use Only
      </footer>
    </div>
  );
}

