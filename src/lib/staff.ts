// Staff directory, roles and permissions for every staff portal.
// Dummy logins: every account's PIN is 1234 until a real backend replaces this file.

export type StaffPortal = "admin" | "support" | "finance" | "operations" | "warehouse" | "delivery";

export type StaffRole =
  | "super_admin"
  | "catalogue_manager"
  | "support_lead"
  | "support_agent"
  | "finance_manager"
  | "finance_executive"
  | "operations_manager"
  | "warehouse_manager"
  | "picker"
  | "packer"
  | "quality_checker"
  | "inventory_officer"
  | "delivery_partner";

/** Every action the shared hub checks before it changes data. */
export type Permission =
  | "orders.view"
  | "orders.release"
  | "orders.assign_staff"
  | "orders.pick"
  | "orders.pack"
  | "orders.qc"
  | "orders.handover"
  | "orders.deliver"
  | "returns.view"
  | "returns.approve"
  | "returns.schedule_pickup"
  | "returns.pickup"
  | "returns.inspect"
  | "refunds.release"
  | "cod.collect"
  | "cod.settle"
  | "stock.view"
  | "stock.adjust"
  | "staff.manage"
  | "catalogue.manage"
  | "audit.view";

export interface RoleInfo {
  label: string;
  portal: StaffPortal;
  /** Where the role lands after signing in. */
  home: string;
  description: string;
  permissions: Permission[];
}

export const ROLES: Record<StaffRole, RoleInfo> = {
  super_admin: {
    label: "Super Admin", portal: "admin", home: "/admin",
    description: "Full platform control: catalogue, staff accounts and roles, settings.",
    permissions: ["staff.manage", "catalogue.manage", "audit.view", "orders.view", "returns.view", "stock.view"],
  },
  catalogue_manager: {
    label: "Catalogue Manager", portal: "admin", home: "/admin/catalogue",
    description: "Products, approvals, brands and promotions.",
    permissions: ["catalogue.manage", "stock.view"],
  },
  support_lead: {
    label: "Support Lead", portal: "support", home: "/portal/support",
    description: "Approves returns, schedules pickups, manages the agent roster.",
    permissions: ["orders.view", "returns.view", "returns.approve", "returns.schedule_pickup", "audit.view"],
  },
  support_agent: {
    label: "Support Agent", portal: "support", home: "/portal/support",
    description: "Handles customer cases and return requests.",
    permissions: ["orders.view", "returns.view", "returns.approve", "returns.schedule_pickup"],
  },
  finance_manager: {
    label: "Finance Manager", portal: "finance", home: "/portal/payment-ledger",
    description: "Releases refunds, settles COD cash, signs off reconciliation.",
    permissions: ["orders.view", "returns.view", "refunds.release", "cod.settle", "audit.view"],
  },
  finance_executive: {
    label: "Finance Executive", portal: "finance", home: "/portal/payment-ledger",
    description: "Prepares refunds and COD settlements for the manager.",
    permissions: ["orders.view", "returns.view", "cod.settle"],
  },
  operations_manager: {
    label: "Operations Manager", portal: "operations", home: "/portal",
    description: "Releases orders to warehouses and watches every hub.",
    permissions: ["orders.view", "orders.release", "returns.view", "stock.view", "audit.view"],
  },
  warehouse_manager: {
    label: "Warehouse Manager", portal: "warehouse", home: "/warehouse/dashboard",
    description: "Assigns pickers, packers and QC, hands parcels to delivery partners.",
    permissions: ["orders.view", "orders.assign_staff", "orders.handover", "returns.view", "returns.inspect", "stock.view", "stock.adjust", "audit.view"],
  },
  picker: {
    label: "Picker", portal: "warehouse", home: "/warehouse/worker",
    description: "Picks the items of orders assigned to them.",
    permissions: ["orders.pick"],
  },
  packer: {
    label: "Packer", portal: "warehouse", home: "/warehouse/worker",
    description: "Packs picked orders and labels the parcel.",
    permissions: ["orders.pack"],
  },
  quality_checker: {
    label: "Quality Checker", portal: "warehouse", home: "/warehouse/worker",
    description: "Checks packed parcels and inspects returned items.",
    permissions: ["orders.qc", "returns.inspect"],
  },
  inventory_officer: {
    label: "Inventory Officer", portal: "warehouse", home: "/warehouse/worker",
    description: "Counts stock and records adjustments.",
    permissions: ["stock.view", "stock.adjust"],
  },
  delivery_partner: {
    label: "Delivery Partner", portal: "delivery", home: "/delivery-partner/dashboard",
    description: "Delivers parcels, collects COD cash and picks up returns.",
    permissions: ["orders.deliver", "cod.collect", "returns.pickup"],
  },
};

export interface StaffMember {
  id: string;
  employeeId: string;
  name: string;
  role: StaffRole;
  /** Warehouse the person works at (warehouse and delivery staff). */
  warehouseId?: string;
  active: boolean;
}

export const STAFF_PIN = "1234";

export const SEED_STAFF: StaffMember[] = [
  { id: "st-adm-1", employeeId: "ADM-001", name: "Dev Kumar", role: "super_admin", active: true },
  { id: "st-adm-2", employeeId: "ADM-002", name: "Meera Iyer", role: "catalogue_manager", active: true },
  { id: "st-sup-1", employeeId: "SUP-101", name: "Ananya Rao", role: "support_lead", active: true },
  { id: "st-sup-2", employeeId: "SUP-102", name: "Rahul Menon", role: "support_agent", active: true },
  { id: "st-fin-1", employeeId: "FIN-201", name: "Kavya Nair", role: "finance_manager", active: true },
  { id: "st-fin-2", employeeId: "FIN-202", name: "Sanjay Pillai", role: "finance_executive", active: true },
  { id: "st-ops-1", employeeId: "OPS-301", name: "Priya Subramanian", role: "operations_manager", active: true },
  { id: "st-wh-1", employeeId: "WH-401", name: "Arjun Mehta", role: "warehouse_manager", warehouseId: "wh-cbe-01", active: true },
  { id: "st-wh-2", employeeId: "WH-411", name: "Kiran Patel", role: "picker", warehouseId: "wh-cbe-01", active: true },
  { id: "st-wh-3", employeeId: "WH-412", name: "Divya Shankar", role: "picker", warehouseId: "wh-cbe-01", active: true },
  { id: "st-wh-4", employeeId: "WH-421", name: "Suresh Babu", role: "packer", warehouseId: "wh-cbe-01", active: true },
  { id: "st-wh-5", employeeId: "WH-422", name: "Lakshmi Devi", role: "packer", warehouseId: "wh-cbe-01", active: true },
  { id: "st-wh-6", employeeId: "WH-431", name: "Faisal Khan", role: "quality_checker", warehouseId: "wh-cbe-01", active: true },
  { id: "st-wh-7", employeeId: "WH-441", name: "Revathi Krishnan", role: "inventory_officer", warehouseId: "wh-cbe-01", active: true },
  { id: "st-dl-1", employeeId: "DL-501", name: "Manoj Kumar", role: "delivery_partner", warehouseId: "wh-cbe-01", active: true },
  { id: "st-dl-2", employeeId: "DL-502", name: "Selvi Ramesh", role: "delivery_partner", warehouseId: "wh-cbe-01", active: true },
];

export const PORTAL_INFO: Record<StaffPortal, { name: string; accent: string }> = {
  admin: { name: "Admin Portal", accent: "#B45309" },
  support: { name: "Support Portal", accent: "#0284C7" },
  finance: { name: "Finance Portal", accent: "#DC2626" },
  operations: { name: "Operations Portal", accent: "#0B5132" },
  warehouse: { name: "Warehouse Portal", accent: "#033129" },
  delivery: { name: "Delivery Partner Portal", accent: "#7C3AED" },
};

export const can = (member: StaffMember | null | undefined, permission: Permission) =>
  !!member && member.active && ROLES[member.role].permissions.includes(permission);

export const portalOf = (member: StaffMember) => ROLES[member.role].portal;

/** Which pages inside its own portal a role may open. Anything not listed is open to every role of that portal. */
const ROUTE_RULES: { prefix: string; roles: StaffRole[] }[] = [
  // Admin: the catalogue manager runs the catalogue; only the super admin manages staff, settings and audit.
  { prefix: "/admin/users", roles: ["super_admin"] },
  { prefix: "/admin/settings", roles: ["super_admin"] },
  { prefix: "/admin/audit", roles: ["super_admin"] },
  { prefix: "/admin/reports", roles: ["super_admin"] },
  // Warehouse: floor staff work only in their own workspace; the manager runs everything else.
  { prefix: "/warehouse/worker", roles: ["picker", "packer", "quality_checker", "inventory_officer"] },
  { prefix: "/warehouse", roles: ["warehouse_manager"] },
];

export function canOpen(member: StaffMember, pathname: string): boolean {
  const rule = ROUTE_RULES.find((r) => pathname === r.prefix || pathname.startsWith(`${r.prefix}/`));
  return !rule || rule.roles.includes(member.role);
}

export const staffOfPortal = (staff: StaffMember[], portal: StaffPortal) => staff.filter((s) => ROLES[s.role].portal === portal);
