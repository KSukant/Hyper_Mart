"use client";
import { useShallow } from "zustand/react/shallow";
import { ManagerPipelinePanel, WarehouseTeamPanel } from "@/components/hub/HubPanels";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { WarehouseManagerShell } from "@/components/warehouse/WarehouseManagerShell";
import { useWarehouseStore } from "@/store/warehouseStore";
import type { WarehouseOrder, WarehouseRole, WarehouseUser } from "@/types/warehouse";
import {
  ClipboardList,
  PackageCheck,
  ShieldCheck,
  Boxes,
  KeyRound,
  ArrowUpRight,
  Search,
  Filter,
  CheckCircle2,
  Clock,
  Truck,
  UserCheck,
  Sparkles,
} from "lucide-react";

type AssignableRoleKey = "picker" | "packer" | "quality_checker" | "inventory_officer";

interface RoleColumnMeta {
  role: AssignableRoleKey;
  label: string;
  shortLabel: string;
  loginSlug: string;
  workerPath: string;
  orderField: keyof Pick<
    WarehouseOrder,
    "assignedPicker" | "assignedPacker" | "assignedQC" | "assignedInventoryOfficer"
  >;
  badgeBg: string;
  badgeText: string;
  borderAccent: string;
  icon: React.ComponentType<{ className?: string }>;
}

const ASSIGNABLE_ROLES: RoleColumnMeta[] = [
  {
    role: "picker",
    label: "Picker",
    shortLabel: "Pick",
    loginSlug: "/login/warehouse",
    workerPath: "/warehouse/worker/picker/tasks",
    orderField: "assignedPicker",
    badgeBg: "bg-emerald-50",
    badgeText: "text-emerald-800",
    borderAccent: "border-emerald-200",
    icon: ClipboardList,
  },
  {
    role: "packer",
    label: "Packer",
    shortLabel: "Pack",
    loginSlug: "/login/warehouse",
    workerPath: "/warehouse/worker/packer/tasks",
    orderField: "assignedPacker",
    badgeBg: "bg-blue-50",
    badgeText: "text-blue-800",
    borderAccent: "border-blue-200",
    icon: PackageCheck,
  },
  {
    role: "quality_checker",
    label: "Quality Checker",
    shortLabel: "QC",
    loginSlug: "/login/warehouse",
    workerPath: "/warehouse/worker/quality-checker/tasks",
    orderField: "assignedQC",
    badgeBg: "bg-violet-50",
    badgeText: "text-violet-800",
    borderAccent: "border-violet-200",
    icon: ShieldCheck,
  },
  {
    role: "inventory_officer",
    label: "Inventory Officer",
    shortLabel: "Inventory",
    loginSlug: "/login/warehouse",
    workerPath: "/warehouse/worker/inventory-officer/tasks",
    orderField: "assignedInventoryOfficer",
    badgeBg: "bg-amber-50",
    badgeText: "text-amber-800",
    borderAccent: "border-amber-200",
    icon: Boxes,
  },
];

const EXTRA_ROLE_LOGINS = [
  {
    label: "Courier Operator Login",
    href: "/login/warehouse",
    icon: Truck,
  },
  {
    label: "Manager Login",
    href: "/login/warehouse",
    icon: KeyRound,
  },
];

const STATUS_BADGE_MAP: Record<string, string> = {
  received: "bg-slate-100 text-slate-700 border-slate-200",
  picking: "bg-emerald-50 text-emerald-700 border-emerald-200",
  picked: "bg-teal-50 text-teal-700 border-teal-200",
  packing: "bg-sky-50 text-sky-700 border-sky-200",
  packed: "bg-blue-50 text-blue-700 border-blue-200",
  qc_pending: "bg-violet-50 text-violet-700 border-violet-200",
  qc_approved: "bg-emerald-50 text-emerald-700 border-emerald-200",
  qc_rejected: "bg-rose-50 text-rose-700 border-rose-200",
  handover_ready: "bg-indigo-50 text-indigo-700 border-indigo-200",
  dispatched: "bg-gray-100 text-gray-700 border-gray-200",
  delivered: "bg-gray-100 text-gray-700 border-gray-200",
};

const PRIORITY_BADGE_MAP: Record<string, string> = {
  Express: "bg-red-50 text-red-700 border-red-200",
  SameDay: "bg-amber-50 text-amber-700 border-amber-200",
  Standard: "bg-slate-50 text-slate-700 border-slate-200",
};

function getRoleUsers(users: WarehouseUser[], role: WarehouseRole): WarehouseUser[] {
  return users.filter((u) => u.role === role);
}

function countOrdersForStaff(
  orders: WarehouseOrder[],
  field: RoleColumnMeta["orderField"],
  staffName: string
): number {
  return orders.filter((ord) => ord[field] === staffName).length;
}

export default function WarehouseAssignmentsPage() {
  const { orders, availableUsers, assignOrderStaff } = useWarehouseStore(useShallow((s) => ({ orders: s.orders, availableUsers: s.availableUsers, assignOrderStaff: s.assignOrderStaff })));

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [recentChange, setRecentChange] = useState<string | null>(null);

  const staffByRole = useMemo(() => {
    return {
      picker: getRoleUsers(availableUsers, "picker"),
      packer: getRoleUsers(availableUsers, "packer"),
      quality_checker: getRoleUsers(availableUsers, "quality_checker"),
      inventory_officer: getRoleUsers(availableUsers, "inventory_officer"),
    };
  }, [availableUsers]);

  const filteredOrders = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return orders.filter((ord) => {
      const matchesStatus = statusFilter === "all" || ord.status === statusFilter;
      if (!matchesStatus) return false;
      if (!query) return true;
      return (
        ord.orderNumber.toLowerCase().includes(query) ||
        ord.customerName.toLowerCase().includes(query) ||
        (ord.assignedPicker ?? "").toLowerCase().includes(query) ||
        (ord.assignedPacker ?? "").toLowerCase().includes(query) ||
        (ord.assignedQC ?? "").toLowerCase().includes(query) ||
        (ord.assignedInventoryOfficer ?? "").toLowerCase().includes(query)
      );
    });
  }, [orders, searchQuery, statusFilter]);

  const handleAssign = (
    order: WarehouseOrder,
    roleMeta: RoleColumnMeta,
    staffName: string
  ) => {
    assignOrderStaff(order.id, roleMeta.role, staffName);
    setRecentChange(
      `${order.orderNumber} assigned ${roleMeta.label} to ${staffName || "Unassigned"}`
    );
  };

  const handleAutoBalance = () => {
    orders.forEach((order, idx) => {
      ASSIGNABLE_ROLES.forEach((roleMeta) => {
        if (!order[roleMeta.orderField]) {
          const candidates = staffByRole[roleMeta.role];
          if (candidates.length > 0) {
            const pickedStaff = candidates[idx % candidates.length];
            assignOrderStaff(order.id, roleMeta.role, pickedStaff.name);
          }
        }
      });
    });
    setRecentChange("Auto-assigned all unassigned floor roles across active orders.");
  };

  return (
    <WarehouseManagerShell pageTitle="Staff Assignments & Logins">
      <div className="space-y-6">
        <ManagerPipelinePanel />
        <WarehouseTeamPanel />
        {/* Top Action Banner */}
        <div className="bg-white rounded-2xl border border-gray-200 p-5 sm:p-6 shadow-xs">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 text-xs font-semibold mb-2">
                <UserCheck className="w-3.5 h-3.5" />
                Live Shift Roster & Role Access
              </div>
              <h2 className="font-display font-bold text-xl sm:text-2xl text-[#17231E]">
                Floor Staff Assignment & Role Login Terminals
              </h2>
              <p className="text-sm text-gray-600 mt-1 max-w-2xl">
                Assign Pickers, Packers, Quality Checkers, and Inventory Officers to each warehouse
                order, monitor operator workloads, or open any role&apos;s dedicated login terminal.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleAutoBalance}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                Auto-Fill Missing Staff
              </button>
              <Link
                href="/login/warehouse"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 text-gray-800 text-sm font-semibold transition-colors"
              >
                <KeyRound className="w-4 h-4 text-emerald-700" />
                All Role Logins Hub
              </Link>
              {EXTRA_ROLE_LOGINS.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl border border-gray-200 bg-gray-50 hover:bg-gray-100 text-gray-700 text-xs font-semibold transition-colors"
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {item.label}
                  </Link>
                );
              })}
            </div>
          </div>

          {recentChange && (
            <div className="mt-4 flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm font-medium">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{recentChange}</span>
            </div>
          )}
        </div>

        {/* Role Workload & Separate Login Launchers */}
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {ASSIGNABLE_ROLES.map((meta) => {
            const Icon = meta.icon;
            const roleUsers = staffByRole[meta.role];
            const assignedOrderCount = orders.filter((o) => Boolean(o[meta.orderField])).length;

            return (
              <div
                key={meta.role}
                className="bg-white rounded-2xl border border-gray-200 p-4 flex flex-col justify-between shadow-xs"
              >
                <div>
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2.5">
                      <div
                        className={`w-10 h-10 rounded-xl ${meta.badgeBg} ${meta.badgeText} border ${meta.borderAccent} flex items-center justify-center`}
                      >
                        <Icon className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="font-bold text-sm text-[#17231E]">{meta.label}</h3>
                        <p className="text-xs text-gray-500">
                          {roleUsers.length} active staff • {assignedOrderCount}/{orders.length}{" "}
                          orders covered
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Operator Breakdown */}
                  <div className="space-y-2 mt-3">
                    {roleUsers.map((staff) => {
                      const count = countOrdersForStaff(orders, meta.orderField, staff.name);
                      return (
                        <div
                          key={staff.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-gray-50 border border-gray-100"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-7 h-7 rounded-lg bg-[#17231E] text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                              {staff.avatar}
                            </span>
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-gray-900 truncate">
                                {staff.name}
                              </p>
                              <p className="text-[11px] text-gray-500 truncate">
                                {staff.employeeBadge} • {staff.station}
                              </p>
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded-full bg-white border border-gray-200 text-[11px] font-bold text-gray-700 shrink-0">
                            {count} {count === 1 ? "order" : "orders"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Role Login Launcher */}
                <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between gap-2">
                  <Link
                    href={meta.loginSlug}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#17231E] hover:bg-[#23352D] text-white text-xs font-semibold transition-colors"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    Open {meta.shortLabel} Login
                  </Link>
                  <Link
                    href={meta.workerPath}
                    className="inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl border border-gray-200 hover:bg-gray-50 text-gray-700 text-xs font-semibold transition-colors"
                    title={`Go to ${meta.label} task queue`}
                  >
                    Queue
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            );
          })}
        </div>

        {/* Order Assignment Matrix */}
        <div className="bg-white rounded-2xl border border-gray-200 shadow-xs overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-gray-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h3 className="font-display font-bold text-lg text-[#17231E]">
                Order Staff Assignment Matrix
              </h3>
              <p className="text-xs text-gray-500">
                Changes sync immediately into each worker&apos;s personal task queue and audit log.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search order or staff name..."
                  className="pl-9 pr-3 py-2 text-xs sm:text-sm rounded-xl border border-gray-200 bg-gray-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600 w-56"
                />
              </div>

              <div className="flex items-center gap-1.5 bg-gray-50 border border-gray-200 rounded-xl px-2.5 py-1.5">
                <Filter className="w-3.5 h-3.5 text-gray-500" />
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  aria-label="Filter by order status"
                  className="bg-transparent text-xs sm:text-sm font-medium text-gray-700 focus:outline-none cursor-pointer"
                >
                  <option value="all">All Statuses</option>
                  <option value="received">Received</option>
                  <option value="picking">Picking</option>
                  <option value="picked">Picked</option>
                  <option value="packing">Packing</option>
                  <option value="packed">Packed</option>
                  <option value="qc_pending">QC Pending</option>
                  <option value="qc_approved">QC Approved</option>
                  <option value="qc_rejected">QC Rejected</option>
                  <option value="handover_ready">Handover Ready</option>
                  <option value="dispatched">Dispatched</option>
                  <option value="delivered">Delivered</option>
                </select>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-gray-50/80 border-b border-gray-200 text-[11px] font-bold uppercase tracking-wider text-gray-500">
                  <th className="py-3.5 px-4">Order &amp; SLA</th>
                  <th className="py-3.5 px-3">Status</th>
                  {ASSIGNABLE_ROLES.map((meta) => (
                    <th key={meta.role} className="py-3.5 px-3 min-w-[175px]">
                      {meta.label}
                    </th>
                  ))}
                  <th className="py-3.5 px-4 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 text-sm">
                {filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-gray-500 text-sm">
                      No warehouse orders match your filter criteria.
                    </td>
                  </tr>
                ) : (
                  filteredOrders.map((order) => (
                    <tr key={order.id} className="hover:bg-gray-50/60 transition-colors">
                      <td className="py-3.5 px-4 align-top">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-[#17231E] text-sm">
                            {order.orderNumber}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              PRIORITY_BADGE_MAP[order.priority] ?? PRIORITY_BADGE_MAP.Standard
                            }`}
                          >
                            {order.priority}
                          </span>
                        </div>
                        <p className="text-xs text-gray-600 mt-0.5">{order.customerName}</p>
                        <div className="flex items-center gap-2 mt-1 text-[11px] text-gray-500">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            Due {order.deliveryDeadline}
                          </span>
                          <span>• {order.totalUnits} units</span>
                        </div>
                      </td>

                      <td className="py-3.5 px-3 align-top">
                        <span
                          className={`inline-flex px-2.5 py-1 rounded-full text-[11px] font-bold border uppercase tracking-wide ${
                            STATUS_BADGE_MAP[order.status] ?? STATUS_BADGE_MAP.received
                          }`}
                        >
                          {order.status.replace("_", " ")}
                        </span>
                        {order.toteId && (
                          <p className="text-[11px] text-gray-500 mt-1">Tote: {order.toteId}</p>
                        )}
                        {order.packageId && (
                          <p className="text-[11px] text-gray-500">Box: {order.packageId}</p>
                        )}
                      </td>

                      {ASSIGNABLE_ROLES.map((meta) => {
                        const candidates = staffByRole[meta.role];
                        const currentAssigned = order[meta.orderField] ?? "";
                        return (
                          <td key={meta.role} className="py-3.5 px-3 align-top">
                            <select
                              aria-label={`Assign ${meta.label} for ${order.orderNumber}`}
                              value={currentAssigned}
                              onChange={(e) => handleAssign(order, meta, e.target.value)}
                              className={`w-full px-2.5 py-2 rounded-xl border text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-600/20 cursor-pointer transition-colors ${
                                currentAssigned
                                  ? "bg-white border-gray-300 text-gray-900"
                                  : "bg-amber-50/70 border-amber-300 text-amber-900"
                              }`}
                            >
                              <option value="">Unassigned</option>
                              {candidates.map((staff) => (
                                <option key={staff.id} value={staff.name}>
                                  {staff.name} ({staff.employeeBadge})
                                </option>
                              ))}
                            </select>
                          </td>
                        );
                      })}

                      <td className="py-3.5 px-4 align-top text-right">
                        <Link
                          href={`/warehouse/orders/${order.id}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 hover:bg-gray-100 text-xs font-semibold text-gray-700 transition-colors"
                        >
                          Inspect
                          <ArrowUpRight className="w-3.5 h-3.5" />
                        </Link>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </WarehouseManagerShell>
  );
}

