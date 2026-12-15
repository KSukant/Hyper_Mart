"use client";
import { useShallow } from "zustand/react/shallow";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { useWarehouseStore } from "@/store/warehouseStore";
import type { WarehouseOrder } from "@/types/warehouse";
import {
  CheckCircle2,
  Clock,
  KeyRound,
  PackageCheck,
  ShieldAlert,
  ShieldCheck,
  ClipboardCheck,
  Boxes,
  ArrowRight,
  UserCheck,
} from "lucide-react";

type FloorWorkerRole = "picker" | "packer" | "quality_checker" | "inventory_officer";

interface RolePanelConfig {
  role: FloorWorkerRole;
  title: string;
  subtitle: string;
  loginHref: string;
  currentTaskHref: string;
  orderField: keyof Pick<
    WarehouseOrder,
    "assignedPicker" | "assignedPacker" | "assignedQC" | "assignedInventoryOfficer"
  >;
  badgeClass: string;
}

const ROLE_PANEL_CONFIG: Record<FloorWorkerRole, RolePanelConfig> = {
  picker: {
    role: "picker",
    title: "Live Assigned Pick Orders",
    subtitle: "Orders routed directly to your handheld by the Warehouse Manager",
    loginHref: "/login/warehouse",
    currentTaskHref: "/warehouse/worker/picker/current",
    orderField: "assignedPicker",
    badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200",
  },
  packer: {
    role: "packer",
    title: "Live Assigned Packing Queue",
    subtitle: "Totes and orders assigned to your packing station",
    loginHref: "/login/warehouse",
    currentTaskHref: "/warehouse/worker/packer/current",
    orderField: "assignedPacker",
    badgeClass: "bg-blue-50 text-blue-800 border-blue-200",
  },
  quality_checker: {
    role: "quality_checker",
    title: "Live QC Inspection Assignments",
    subtitle: "Packed shipments assigned for weight, seal, and barcode audit",
    loginHref: "/login/warehouse",
    currentTaskHref: "/warehouse/worker/quality-checker/current",
    orderField: "assignedQC",
    badgeClass: "bg-violet-50 text-violet-800 border-violet-200",
  },
  inventory_officer: {
    role: "inventory_officer",
    title: "Live Inventory & Bin Audit Assignments",
    subtitle: "Order replenishment & bin verification tasks assigned to your badge",
    loginHref: "/login/warehouse",
    currentTaskHref: "/warehouse/worker/inventory-officer/current",
    orderField: "assignedInventoryOfficer",
    badgeClass: "bg-amber-50 text-amber-800 border-amber-200",
  },
};

const ORDER_STATUS_STYLES: Record<string, string> = {
  received: "bg-slate-100 text-slate-700",
  picking: "bg-emerald-100 text-emerald-800",
  picked: "bg-teal-100 text-teal-800",
  packing: "bg-sky-100 text-sky-800",
  packed: "bg-blue-100 text-blue-800",
  qc_pending: "bg-violet-100 text-violet-800",
  qc_approved: "bg-emerald-100 text-emerald-800",
  qc_rejected: "bg-rose-100 text-rose-800",
  handover_ready: "bg-indigo-100 text-indigo-800",
  dispatched: "bg-gray-100 text-gray-700",
  delivered: "bg-gray-100 text-gray-700",
};

interface WorkerAssignedOrdersPanelProps {
  role: FloorWorkerRole;
}

export function WorkerAssignedOrdersPanel({ role }: WorkerAssignedOrdersPanelProps) {
  const { currentUser, orders, stockTakeCounts, completePickTask, completePackTask, recordQCInspection, recordStockTakeScan } = useWarehouseStore(useShallow((s) => ({ currentUser: s.currentUser, orders: s.orders, stockTakeCounts: s.stockTakeCounts, completePickTask: s.completePickTask, completePackTask: s.completePackTask, recordQCInspection: s.recordQCInspection, recordStockTakeScan: s.recordStockTakeScan })));

  const [scope, setScope] = useState<"mine" | "all">("mine");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [verifiedOrderIds, setVerifiedOrderIds] = useState<Record<string, boolean>>({});

  const config = ROLE_PANEL_CONFIG[role];

  const myOrders = useMemo(
    () => orders.filter((ord) => ord[config.orderField] === currentUser.name),
    [orders, config.orderField, currentUser.name]
  );

  const visibleOrders = scope === "mine" ? myOrders : orders;

  const handleCompletePick = (ord: WarehouseOrder) => {
    completePickTask(ord.id, ord.toteId ?? `T-${ord.id.slice(-2)}`);
    setFeedback(`Marked ${ord.orderNumber} pick complete & staged for Packing.`);
  };

  const handleCompletePack = (ord: WarehouseOrder) => {
    completePackTask(ord.id, ord.packageId ?? `PKG-${ord.id.slice(-3)}`, ord.cartonSize ?? "Box M");
    setFeedback(`Sealed ${ord.orderNumber} and queued for QC Inspection.`);
  };

  const handleQC = (ord: WarehouseOrder, result: "PASSED" | "REJECTED") => {
    recordQCInspection({
      orderId: ord.id,
      result,
      defectReason: result === "REJECTED" ? "Packaging Integrity Hold" : undefined,
    });
    setFeedback(
      result === "PASSED"
        ? `QC Passed for ${ord.orderNumber} — cleared for Dispatch Dock.`
        : `QC Rejected ${ord.orderNumber} — flagged for repack review.`
    );
  };

  const handleVerifyStock = (ord: WarehouseOrder) => {
    const primaryItem = ord.items[0];
    if (primaryItem) {
      recordStockTakeScan(primaryItem.binLocation, primaryItem.requiredQty);
      setFeedback(
        `Verified bin ${primaryItem.binLocation} (${primaryItem.sku}) for ${ord.orderNumber}.`
      );
    } else {
      setFeedback(`Logged inventory verification for ${ord.orderNumber}.`);
    }
    setVerifiedOrderIds((prev) => ({ ...prev, [ord.id]: true }));
  };

  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-4 shadow-2xs space-y-3">
      {/* Header Row */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className={`p-2 rounded-xl border ${config.badgeClass} shrink-0`}>
            <UserCheck className="w-4 h-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-[#17231E]">{config.title}</h2>
              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${config.badgeClass}`}>
                Signed in: {currentUser.name} ({currentUser.employeeBadge})
              </span>
            </div>
            <p className="text-[11px] text-gray-500 mt-0.5">{config.subtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Scope Toggle */}
          <div className="inline-flex rounded-xl border border-gray-200 bg-gray-50 p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setScope("mine")}
              className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                scope === "mine"
                  ? "bg-[#17231E] text-white shadow-2xs"
                  : "text-gray-600 hover:text-gray-900"
              }`}
            >
              My Assigned ({myOrders.length})
            </button>
            <button
              type="button"
              onClick={() => setScope("all")}
              className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                scope === "all"
                  ? "bg-[#17231E] text-white shadow-2xs"
                  : "text-gray-600 hover:text-gray-900"
              }`}
            >
              All Facility ({orders.length})
            </button>
          </div>

          <Link
            href="/warehouse/assignments"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-gray-200 hover:bg-gray-50 text-[11px] font-semibold text-gray-700 transition"
          >
            Manager Assign
          </Link>

          <Link
            href={config.loginHref}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[11px] font-semibold text-emerald-800 transition"
          >
            <KeyRound className="w-3 h-3" />
            Switch Operator
          </Link>
        </div>
      </div>

      {feedback && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium">
          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* Live Orders List */}
      {visibleOrders.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-200 bg-gray-50/70 p-4 text-center">
          <p className="text-xs font-semibold text-gray-700">
            No orders are currently assigned to {currentUser.name} for this role.
          </p>
          <p className="text-[11px] text-gray-500 mt-1">
            Switch to another operator via Role Login or ask the Manager to assign orders.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {visibleOrders.map((ord) => {
            const firstItem = ord.items[0];
            const matchingCount = firstItem
              ? stockTakeCounts.find((c) => c.binLocation === firstItem.binLocation)
              : undefined;
            const isVerified = Boolean(verifiedOrderIds[ord.id]);

            return (
              <div
                key={ord.id}
                className="rounded-xl border border-gray-200 bg-gray-50/50 p-3 flex flex-col justify-between gap-2.5 hover:border-emerald-300 transition"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-xs text-[#17231E]">
                      {ord.orderNumber}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        ORDER_STATUS_STYLES[ord.status] ?? "bg-gray-100 text-gray-700"
                      }`}
                    >
                      {ord.status.replace("_", " ")}
                    </span>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-gray-600">
                    <span className="font-medium text-gray-800 truncate">{ord.customerName}</span>
                    <span className="inline-flex items-center gap-1 text-gray-500 shrink-0">
                      <Clock className="w-3 h-3" />
                      {ord.deliveryDeadline}
                    </span>
                  </div>

                  {firstItem && (
                    <div className="text-[11px] bg-white border border-gray-200/80 rounded-lg px-2.5 py-1.5 text-gray-700">
                      <span className="font-semibold">{firstItem.name}</span>
                      <div className="flex items-center justify-between text-[10px] text-gray-500 mt-0.5">
                        <span>
                          Bin: <strong className="font-mono text-gray-800">{firstItem.binLocation}</strong>
                        </span>
                        <span>
                          {ord.totalUnits} total units ({ord.items.length} SKUs)
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-1 text-[10px] text-gray-500">
                    <span>Pick: <strong>{ord.assignedPicker ?? "—"}</strong></span>
                    <span>• Pack: <strong>{ord.assignedPacker ?? "—"}</strong></span>
                    <span>• QC: <strong>{ord.assignedQC ?? "—"}</strong></span>
                    <span>• Inv: <strong>{ord.assignedInventoryOfficer ?? "—"}</strong></span>
                  </div>
                </div>

                {/* Role Action Row */}
                <div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-gray-200/70">
                  <Link
                    href={config.currentTaskHref}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-gray-200 bg-white hover:bg-gray-100 text-[11px] font-semibold text-gray-700"
                  >
                    Open Screen
                    <ArrowRight className="w-3 h-3" />
                  </Link>

                  {role === "picker" && (
                    ord.status === "received" || ord.status === "picking" ? (
                      <button
                        type="button"
                        onClick={() => handleCompletePick(ord)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#087A4A] hover:bg-[#065A37] text-white text-[11px] font-bold cursor-pointer"
                      >
                        <ClipboardCheck className="w-3.5 h-3.5" />
                        Complete Pick
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Picked
                      </span>
                    )
                  )}

                  {role === "packer" && (
                    ord.status === "received" ||
                    ord.status === "picking" ||
                    ord.status === "picked" ||
                    ord.status === "packing" ? (
                      <button
                        type="button"
                        onClick={() => handleCompletePack(ord)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-bold cursor-pointer"
                      >
                        <PackageCheck className="w-3.5 h-3.5" />
                        Seal &amp; Send to QC
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Packed
                      </span>
                    )
                  )}

                  {role === "quality_checker" && (
                    ord.status === "qc_approved" ||
                    ord.status === "handover_ready" ||
                    ord.status === "dispatched" ||
                    ord.status === "delivered" ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal-700">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        QC Approved
                      </span>
                    ) : (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleQC(ord, "PASSED")}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold cursor-pointer"
                        >
                          <ShieldCheck className="w-3 h-3" />
                          Pass QC
                        </button>
                        <button
                          type="button"
                          onClick={() => handleQC(ord, "REJECTED")}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-[11px] font-bold cursor-pointer"
                        >
                          <ShieldAlert className="w-3 h-3" />
                          Hold
                        </button>
                      </div>
                    )
                  )}

                  {role === "inventory_officer" && (
                    <button
                      type="button"
                      onClick={() => handleVerifyStock(ord)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        isVerified || matchingCount?.status === "matched"
                          ? "bg-emerald-50 border border-emerald-200 text-emerald-800"
                          : "bg-amber-600 hover:bg-amber-700 text-white"
                      }`}
                    >
                      <Boxes className="w-3.5 h-3.5" />
                      {isVerified || matchingCount?.status === "matched"
                        ? "Stock Verified"
                        : "Verify Stock"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

