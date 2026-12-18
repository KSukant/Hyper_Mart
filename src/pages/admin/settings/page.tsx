import React, { useEffect, useState } from "react";
import { Link } from "react-router";
import { ArrowLeft, Save, ShieldCheck, RotateCcw, Database, Trash2, RefreshCw } from "lucide-react";
import { useAdminStore } from "@/store/adminStore";
import { useHm } from "@/store/hm";
import {
  loadSampleOrders,
  removeSampleOrders,
  resetAllActivityData,
  resetAndLoadSampleOrders,
} from "@/lib/api/settings";
import { verifySampleConsistency } from "@/lib/seed/verifySampleConsistency";
import { useGateStaff } from "@/components/hub/StaffGate";
import type { HmActor } from "@/store/hmTypes";
import { isApiDataSource } from "@/lib/api/http";
import { useCan } from "@/store/staffSession";
import { AdminSettingsForm } from "@/components/admin/AdminSettingsForm";
import { useAdminResource } from "@/lib/api/adminSync";
import { fetchEnvironmentApi, runSampleActionApi, verifySamplesApi, type SampleAction } from "@/lib/api/adminSettings";
import { formatINR } from "@/lib/format";

type ConfirmKind = "reset" | "load_samples" | "remove_samples" | "reset_and_load" | null;

export default function OperationalSettingsDirectPage() {
  const addToast = useAdminStore((s) => s.addToast);
  const gate = useGateStaff();
  const hmOrders = useHm((s) => s.orders);
  const sampleCount = hmOrders.filter((o) => o.source === "sample").length;
  const realCount = hmOrders.filter((o) => o.source !== "sample").length;


  const [deliveryThreshold, setDeliveryThreshold] = useState("499");
  const [autoRefundDays, setAutoRefundDays] = useState("5");
  const [require2FA, setRequire2FA] = useState(true);
  const [confirmKind, setConfirmKind] = useState<ConfirmKind>(null);
  const [busy, setBusy] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const api = isApiDataSource();
  const canSamples = useCan("admin", "samples.manage");
  const dashboard = useAdminResource("dashboard");
  const [env, setEnv] = useState<string | null>(null);
  useEffect(() => {
    if (!api) return;
    void fetchEnvironmentApi().then(setEnv);
  }, [api]);
  // Api mode: the backend decides. Nothing is offered in production or to members without the permission.
  const sampleToolsVisible = !api || (env !== null && env !== "production" && canSamples);
  const isSuperAdmin = api ? canSamples : gate?.staff.role === "super_admin";
  const actor: HmActor = gate
    ? { id: gate.staff.employeeId, name: gate.staff.name, role: gate.staff.role }
    : { id: "ADM-001", name: "Dev Kumar", role: "super_admin" };

  const API_ACTIONS: Record<Exclude<ConfirmKind, null>, SampleAction> = {
    reset: "reset-activity",
    load_samples: "load",
    remove_samples: "remove",
    reset_and_load: "reset-and-load",
  };

  /** Api mode: the backend does the work; the check result below is its own verification. */
  const runBackendAction = async (action: Exclude<ConfirmKind, null>) => {
    const res = await runSampleActionApi(API_ACTIONS[action]);
    if (!res.ok) {
      setStatusBanner(res.error.message);
      addToast({ title: "Action failed", description: res.error.message, type: "error" });
      return;
    }
    if (action === "reset" || action === "remove_samples") {
      const msg = action === "reset" ? "All activity data cleared and starting stock restored." : "Sample orders removed and their stock restored.";
      setStatusBanner(msg);
      addToast({ title: action === "reset" ? "Activity data cleared" : "Sample orders removed", description: msg, type: "success" });
      return;
    }
    const check = await verifySamplesApi();
    const msg = check.ok
      ? `Sample orders loaded (${check.data.total - check.data.failedCount}/${check.data.total} consistency checks passed, net revenue ${formatINR(check.data.netRevenue)})`
      : "Sample orders loaded.";
    setStatusBanner(msg);
    addToast({ title: "Sample orders loaded", description: msg, type: check.ok && check.data.passed ? "success" : "warning" });
  };

  const handleConfirmAction = async () => {
    const action = confirmKind;
    if (!action) return;
    setBusy(true);
    try {
      if (api) {
        await runBackendAction(action);
        return;
      }
      if (action === "reset") {
        const res = await resetAllActivityData(actor.role, actor);
        setStatusBanner(res.ok ? res.message ?? "Activity data cleared." : res.error.message);
        addToast({
          title: res.ok ? "Activity data cleared" : "Reset failed",
          description: res.ok ? res.message : res.error.message,
          type: res.ok ? "success" : "error",
        });
      } else if (action === "load_samples") {
        const res = await loadSampleOrders(actor);
        if (res.ok) {
          const check = verifySampleConsistency();
          const msg = `${res.data.seededKeys.length > 0 ? "5 sample orders loaded" : "Sample orders already present"} (${check.total - check.failedCount}/${check.total} consistency checks passed)`;
          setStatusBanner(msg);
          addToast({ title: "5 sample orders loaded", description: msg, type: check.passed ? "success" : "warning" });
        } else {
          setStatusBanner(res.error.message);
          addToast({ title: "Sample load failed", description: res.error.message, type: "error" });
        }
      } else if (action === "remove_samples") {
        const res = await removeSampleOrders(actor);
        const msg = res.ok ? res.message ?? "Sample orders removed." : res.error.message;
        setStatusBanner(msg);
        addToast({
          title: res.ok ? "Sample orders removed" : "Remove failed",
          description: msg,
          type: res.ok ? "success" : "error",
        });
      } else if (action === "reset_and_load") {
        const res = await resetAndLoadSampleOrders(actor);
        if (res.ok) {
          const check = verifySampleConsistency();
          const msg = `Reset complete & 5 sample orders loaded (${check.total - check.failedCount}/${check.total} consistency checks passed)`;
          setStatusBanner(msg);
          addToast({ title: "5 sample orders loaded", description: msg, type: check.passed ? "success" : "warning" });
        } else {
          setStatusBanner(res.error.message);
          addToast({ title: "Reset and load failed", description: res.error.message, type: "error" });
        }
      }
    } finally {
      setBusy(false);
      setConfirmKind(null);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    addToast({
      title: "Settings Saved",
      description: `Delivery threshold set to ₹${deliveryThreshold}, auto-refund window ${autoRefundDays} days.`,
      type: "success",
    });
  };

  const CONFIRM_TEXT: Record<Exclude<ConfirmKind, null>, { title: string; body: string; cta: string; danger?: boolean }> = {
    reset: {
      title: "Confirm activity data reset",
      body: "This will permanently clear all orders, stock movements, tasks, payments, COD deposits, returns, refunds, cases and notifications, and restore master inventory quantities. Staff accounts and settings are preserved.",
      cta: "Yes, reset activity data",
      danger: true,
    },
    load_samples: {
      title: "Load 5 sample delivered orders",
      body: "Replays scenarios S1–S5 through the full checkout, warehouse, QC, delivery and Finance flow (tagged source='sample' so they can be removed cleanly later).",
      cta: "Yes, load sample orders",
    },
    remove_samples: {
      title: "Remove sample orders",
      body: "Removes only records created by sample scenarios (source='sample') and restores consumed inventory stock. Real customer orders remain untouched.",
      cta: "Yes, remove sample orders",
      danger: true,
    },
    reset_and_load: {
      title: "Reset all activity and load 5 samples",
      body: "Clears all transactional data, restores master starting inventory, then replays the 5 consistent sample delivered orders (S1–S5).",
      cta: "Yes, reset and load samples",
    },
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link
            to="/admin/users"
            className="p-2 rounded-xl bg-white border border-[#E1E8E1] text-[#6B756F] hover:text-[#07563B] hover:bg-[#F7F7F0] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#07563B]">
              <span>System Configuration</span>
              <span>•</span>
              <span>Retail Operations Parameters</span>
            </div>
            <h1 className="text-2xl font-bold text-[#202A25] tracking-tight mt-1">
              Operational Settings
            </h1>
          </div>
        </div>

        <Link
          to="/admin/users"
          className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#07563B] text-xs font-bold text-white hover:bg-[#06452F] shadow-xs transition-colors"
        >
          <ShieldCheck className="w-3.5 h-3.5 text-[#C6F04A]" />
          Access & Roles Matrix
        </Link>
      </div>

      {api ? (
        <div className="p-6 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs space-y-6 max-w-2xl text-xs">
          <div>
            <h3 className="text-base font-bold text-[#202A25]">Operational Safeguards & Thresholds</h3>
            <p className="text-[#6B756F] mt-0.5">Live rules for checkout, returns, cancellation and notifications. Every change is audited with its reason.</p>
          </div>
          <AdminSettingsForm />
        </div>
      ) : (
      <div className="p-6 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs space-y-6 max-w-2xl text-xs">
        <div>
          <h3 className="text-base font-bold text-[#202A25]">Operational Safeguards & Thresholds</h3>
          <p className="text-[#6B756F] mt-0.5">Configure live validation parameters across all warehouse and checkout services.</p>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div className="space-y-1.5">
            <label className="font-bold text-[#202A25] block">
              Free Delivery Basket Threshold (INR)
            </label>
            <input
              type="number"
              value={deliveryThreshold}
              onChange={(e) => setDeliveryThreshold(e.target.value)}
              className="w-full p-2.5 rounded-xl bg-[#F7F7F0] border border-[#E1E8E1] text-xs font-mono font-bold text-[#202A25] focus:outline-none focus:border-[#07563B]"
            />
            <span className="text-[11px] text-[#6B756F]">Baskets above this value qualify for free doorstep delivery.</span>
          </div>

          <div className="space-y-1.5">
            <label className="font-bold text-[#202A25] block">
              Customer Auto-Refund Policy Window (Days)
            </label>
            <input
              type="number"
              value={autoRefundDays}
              onChange={(e) => setAutoRefundDays(e.target.value)}
              className="w-full p-2.5 rounded-xl bg-[#F7F7F0] border border-[#E1E8E1] text-xs font-mono font-bold text-[#202A25] focus:outline-none focus:border-[#07563B]"
            />
            <span className="text-[11px] text-[#6B756F]">Maximum elapsed days post-delivery eligible for one-click claim authorization.</span>
          </div>

          <div className="flex items-center justify-between p-3.5 rounded-xl bg-[#F7F7F0] border border-[#E1E8E1]">
            <div>
              <strong className="text-[#202A25] block">Enforce 2FA For All Operations Staff</strong>
              <span className="text-[11px] text-[#6B756F]">Require biometric or TOTP authenticator token at login.</span>
            </div>
            <input
              type="checkbox"
              checked={require2FA}
              onChange={(e) => setRequire2FA(e.target.checked)}
              className="rounded border-[#E1E8E1] text-[#07563B] focus:ring-[#07563B] h-5 w-5"
            />
          </div>

          <div className="pt-3 border-t border-[#E1E8E1] flex justify-end">
            <button
              type="submit"
              className="px-5 py-2.5 rounded-xl bg-[#07563B] text-white font-bold text-xs hover:bg-[#06452F] flex items-center gap-1.5 shadow-xs transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              Save Operational Rules
            </button>
          </div>
        </form>
      </div>
      )}

      {/* Admin-only Activity Data Reset & Sample Orders Controls */}
      {sampleToolsVisible && (
      <div className="p-6 rounded-2xl bg-white border border-rose-200 shadow-xs space-y-4 max-w-2xl text-xs">
        <div>
          <h3 className="text-base font-bold text-[#202A25]">Activity Data &amp; Sample Orders</h3>
          <p className="text-[#6B756F] mt-0.5">
            Clears transactional data, restores master starting stock, or replays 5 realistic delivered orders (S1–S5) through the real fulfilment pipeline. Active store currently holds{" "}
            {api ? (
              <strong>{dashboard.data?.totalOrders ?? 0} order(s)</strong>
            ) : (
              <>
                <strong>{sampleCount} sample</strong> and <strong>{realCount} real</strong> order(s)
              </>
            )}.
          </p>
        </div>

        {statusBanner && (
          <div role="status" data-testid="sample-status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 font-semibold text-emerald-900">
            {statusBanner}
          </div>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          {isSuperAdmin && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmKind("load_samples")}
                className="px-4 py-2 rounded-xl bg-[#07563B] text-white font-bold text-xs hover:bg-[#06452F] disabled:opacity-50 flex items-center gap-1.5 shadow-xs transition-colors"
              >
                <Database className="w-3.5 h-3.5" />
                Load sample orders
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmKind("remove_samples")}
                className="px-4 py-2 rounded-xl border border-rose-300 bg-white text-rose-700 font-bold text-xs hover:bg-rose-50 disabled:opacity-50 flex items-center gap-1.5 shadow-xs transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove sample orders
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmKind("reset_and_load")}
                className="px-4 py-2 rounded-xl border border-[#07563B]/40 bg-[#F7F7F0] text-[#07563B] font-bold text-xs hover:bg-emerald-50 disabled:opacity-50 flex items-center gap-1.5 shadow-xs transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reset and load samples
              </button>
            </>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => setConfirmKind("reset")}
            className="px-4 py-2 rounded-xl bg-rose-600 text-white font-bold text-xs hover:bg-rose-700 disabled:opacity-50 flex items-center gap-1.5 shadow-xs transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset all activity data
          </button>
        </div>
      </div>
      )}

      {confirmKind && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-2xl bg-white border border-[#E1E8E1] p-6 shadow-xl space-y-4 text-xs">
            <h4 className="text-base font-bold text-[#202A25]">{CONFIRM_TEXT[confirmKind].title}</h4>
            <p className="text-[#6B756F]">{CONFIRM_TEXT[confirmKind].body}</p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmKind(null)}
                className="px-4 py-2 rounded-xl border border-[#E1E8E1] bg-white font-bold text-[#202A25] hover:bg-[#F7F7F0]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmAction}
                className={`px-4 py-2 rounded-xl text-white font-bold ${CONFIRM_TEXT[confirmKind].danger ? "bg-rose-600 hover:bg-rose-700" : "bg-[#07563B] hover:bg-[#06452F]"}`}
              >
                {busy ? "Working…" : CONFIRM_TEXT[confirmKind].cta}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
