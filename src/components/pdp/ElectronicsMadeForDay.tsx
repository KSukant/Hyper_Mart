import { useEffect, useState } from "react";
import { Cpu, CheckCircle2, AlertTriangle, HelpCircle } from "lucide-react";
import type { Product } from "@/types";
import {
  evaluateElectronicsFitApi,
  useMeProfileStore,
  type ElectronicsFitItem,
} from "@/lib/api/batch4";
import { ProfileInvite } from "./ProfileInvite";
import { useAuth } from "@/store";

const BADGE_STYLE: Record<ElectronicsFitItem["verdict"], { label: string; cls: string }> = {
  great: { label: "Great for your day", cls: "bg-emerald-100 text-emerald-800" },
  ok: { label: "Good everyday fit", cls: "bg-sky-100 text-sky-800" },
  not_ideal: { label: "May feel tight for your use", cls: "bg-amber-100 text-amber-800" },
  unknown: { label: "Set device uses to check", cls: "bg-neutral-100 text-neutral-700" },
};

export function ElectronicsMadeForDay({ product }: { product: Product }) {
  const customer = useAuth((s) => s.customer);
  const profile = useMeProfileStore((s) => s.profile);
  const fetchProfile = useMeProfileStore((s) => s.fetchProfile);
  const uses = profile?.device_use?.uses ?? [];
  const [fit, setFit] = useState<ElectronicsFitItem | null>(null);

  useEffect(() => {
    if (customer && !profile) void fetchProfile();
  }, [customer, profile, fetchProfile]);

  useEffect(() => {
    if (uses.length === 0) return;
    let alive = true;
    void evaluateElectronicsFitApi([product.slug], uses).then((res) => {
      if (alive && res.ok && res.data.items[0]) {
        setFit(res.data.items[0]);
      }
    });
    return () => {
      alive = false;
    };
  }, [product.slug, uses.join(",")]);

  const badge = fit ? BADGE_STYLE[fit.verdict] : BADGE_STYLE.unknown;

  return (
    <section
      aria-label="Made for your day"
      className="rounded-3xl border border-line/80 bg-white p-5 shadow-xs space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-primary" />
          <h3 className="text-base font-extrabold text-ink">Made for your day</h3>
        </div>
        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${badge.cls}`}>
          {badge.label}
        </span>
      </div>

      {uses.length === 0 ? (
        <ProfileInvite domain="device" />
      ) : fit ? (
        <ul className="space-y-1.5 text-xs text-ink/85">
          {fit.reasons.map((r) => (
            <li key={r} className="flex items-start gap-2">
              {fit.verdict === "not_ideal" ? (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600 mt-0.5 shrink-0" />
              ) : fit.verdict === "unknown" ? (
                <HelpCircle className="h-3.5 w-3.5 text-neutral-500 mt-0.5 shrink-0" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 mt-0.5 shrink-0" />
              )}
              <span>{r}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted">Checking specs against your daily uses...</p>
      )}
    </section>
  );
}
