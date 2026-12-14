import type { WarehouseRole } from "@/types/warehouse";

export type WarehouseLoginSlug =
  | "manager"
  | "picker"
  | "packer"
  | "quality-checker"
  | "inventory-officer"
  | "courier";

export interface WarehouseRoleAuthMeta {
  slug: WarehouseLoginSlug;
  title: string;
  shortLabel: string;
  description: string;
  allowedRoles: WarehouseRole[];
  defaultRedirect: string;
  badgeText: string;
  accentBg: string;
  accentText: string;
  defaultUserId: string;
}

export const WAREHOUSE_ROLE_AUTH: Record<WarehouseLoginSlug, WarehouseRoleAuthMeta> = {
  manager: {
    slug: "manager",
    title: "Warehouse Manager Login",
    shortLabel: "Warehouse Manager",
    description: "Facility oversight, wave creation, capacity alerts, exceptions, and staff permissions.",
    allowedRoles: ["manager", "supervisor"],
    defaultRedirect: "/warehouse/dashboard",
    badgeText: "MANAGER TERMINAL",
    accentBg: "bg-[#033129]",
    accentText: "text-[#C6F04A]",
    defaultUserId: "usr-mgr",
  },
  picker: {
    slug: "picker",
    title: "Floor Picker Login",
    shortLabel: "Picker",
    description: "Zone bin picking, handheld barcode scanning, short-pick reporting, and tote handoff.",
    allowedRoles: ["picker"],
    defaultRedirect: "/warehouse/worker/picker",
    badgeText: "PICKER TERMINAL",
    accentBg: "bg-[#064E3B]",
    accentText: "text-[#A7F3D0]",
    defaultUserId: "usr-pck",
  },
  packer: {
    slug: "packer",
    title: "Packing Station Login",
    shortLabel: "Packer",
    description: "Tote verification, carton selection, protective cushioning, sealing, and QC dispatch.",
    allowedRoles: ["packer"],
    defaultRedirect: "/warehouse/worker/packer",
    badgeText: "PACKER TERMINAL",
    accentBg: "bg-[#1E3A8A]",
    accentText: "text-[#BFDBFE]",
    defaultUserId: "usr-pak",
  },
  "quality-checker": {
    slug: "quality-checker",
    title: "Quality Checker Login",
    shortLabel: "Quality Checker",
    description: "Freshness grading, tamper-seal checks, shipping label inspection, and release sign-off.",
    allowedRoles: ["quality_checker"],
    defaultRedirect: "/warehouse/worker/quality-checker",
    badgeText: "QC TERMINAL",
    accentBg: "bg-[#78350F]",
    accentText: "text-[#FDE68A]",
    defaultUserId: "usr-qc",
  },
  "inventory-officer": {
    slug: "inventory-officer",
    title: "Inventory Officer Login",
    shortLabel: "Inventory Officer",
    description: "High-rack cycle counts, stock adjustments, expiry audits, and putaway verification.",
    allowedRoles: ["inventory_officer"],
    defaultRedirect: "/warehouse/worker/inventory-officer",
    badgeText: "INVENTORY TERMINAL",
    accentBg: "bg-[#581C87]",
    accentText: "text-[#E9D5FF]",
    defaultUserId: "usr-inv",
  },
  courier: {
    slug: "courier",
    title: "Courier Dock Operator Login",
    shortLabel: "Courier Handover",
    description: "Outbound dock staging, manifest batching, AWB verification, and fleet dispatch.",
    allowedRoles: ["courier_operator", "manager", "supervisor"],
    defaultRedirect: "/warehouse/courier",
    badgeText: "COURIER DOCK TERMINAL",
    accentBg: "bg-[#0F172A]",
    accentText: "text-[#93C5FD]",
    defaultUserId: "usr-courier",
  },
};

export const WAREHOUSE_ROLE_SLUGS: WarehouseLoginSlug[] = [
  "manager",
  "picker",
  "packer",
  "quality-checker",
  "inventory-officer",
  "courier",
];

export function workerRoleToSlug(role: string): WarehouseLoginSlug {
  switch (role.toUpperCase()) {
    case "PICKER":
      return "picker";
    case "PACKER":
      return "packer";
    case "QUALITY_CHECKER":
      return "quality-checker";
    case "INVENTORY_OFFICER":
      return "inventory-officer";
    case "COURIER_OPERATOR":
      return "courier";
    default:
      return "manager";
  }
}

export function workerRoleToWarehouseRole(role: string): WarehouseRole {
  switch (role.toUpperCase()) {
    case "PICKER":
      return "picker";
    case "PACKER":
      return "packer";
    case "QUALITY_CHECKER":
      return "quality_checker";
    case "INVENTORY_OFFICER":
      return "inventory_officer";
    case "COURIER_OPERATOR":
      return "courier_operator";
    default:
      return "manager";
  }
}

