/**
 * Staff directory, roles, permissions and page-access rules for every staff portal.
 *
 * Everything here is demo data that runs in the browser. When a backend exists,
 * replace STAFF / STAFF_PIN with an API call and keep the shapes.
 */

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

export type Permission =
  // admin
  | "admin.users"
  | "admin.catalogue"
  | "admin.audit"
  // support / finance
  | "support.cases"
  | "support.escalate"
  | "finance.ledger"
  | "finance.approve"
  // operations
  | "ops.release"
  // warehouse
  | "wh.assign"
  | "wh.adjust.approve"
  | "wh.handover"
  | "wh.team"
  | "wh.reports"
  | "wh.pick"
  | "wh.pack"
  | "wh.qc"
  | "wh.returns.inspect"
  | "wh.stock.view"
  | "wh.stock.adjust"
  | "wh.stocktake"
  // delivery
  | "delivery.deliver";

/** The demo PIN for every account. One constant so a backend can replace it. */
export const STAFF_PIN = "1234";

/** All demo warehouse staff work here. */
export const DEMO_WAREHOUSE = { id: "wh-cbe-01", name: "Coimbatore" } as const;

export interface PortalInfo {
  id: StaffPortal;
  label: string;
  /** Solid brand colour for the portal (login header, badges). */
  color: string;
  /** Lighter tint used for backgrounds. */
  tint: string;
  tagline: string;
}

export const PORTALS: Record<StaffPortal, PortalInfo> = {
  admin: { id: "admin", label: "Admin", color: "#0B5132", tint: "#E7F3EC", tagline: "Catalogue, users, settings and audit." },
  support: { id: "support", label: "Support", color: "#1D4ED8", tint: "#E8EEFD", tagline: "Cases, complaints, returns and warranty." },
  finance: { id: "finance", label: "Finance", color: "#BE123C", tint: "#FDECEF", tagline: "Payments, refunds, COD and reconciliation." },
  operations: { id: "operations", label: "Operations", color: "#047857", tint: "#E6F5EF", tagline: "Order release, fulfilment and stock." },
  warehouse: { id: "warehouse", label: "Warehouse", color: "#033129", tint: "#EAF7EF", tagline: "Picking, packing, quality and inventory." },
  delivery: { id: "delivery", label: "Delivery", color: "#B45309", tint: "#FEF3E2", tagline: "Routes, deliveries, COD and returns." },
};

/** Staff who sign in with a short PIN (backend tier 3); everyone else uses a password. Label only. */
export const PIN_ROLES: StaffRole[] = ["picker", "packer", "quality_checker", "inventory_officer", "delivery_partner"];

export const PORTAL_IDS = Object.keys(PORTALS) as StaffPortal[];

export const isStaffPortal = (v: string): v is StaffPortal => (PORTAL_IDS as string[]).includes(v);

export interface RoleInfo {
  label: string;
  portal: StaffPortal;
  home: string;
  description: string;
  permissions: Permission[];
  /**
   * Pages this role may open. "/x" matches exactly; "/x/**" matches /x and everything below it.
   */
  pages: string[];
}

const SUPPORT_PAGES = [
  "/portal/support/**",
  "/portal/customer-care/**",
  "/portal/customers/**",
  "/portal/complaints/**",
  "/portal/returns-refunds/**",
  "/portal/warranty-repair/**",
];
const FINANCE_PAGES = [
  "/portal/payment-ledger/**",
  "/portal/cod-settlement/**",
  "/portal/refund-processing/**",
  "/portal/payment-exceptions/**",
  "/portal/finance/**",
];
const OPERATIONS_PAGES = [
  "/portal",
  "/portal/orders/**",
  "/portal/fulfilment/**",
  "/portal/inventory/**",
  "/portal/purchase-orders/**",
  "/portal/warehouse-readiness/**",
  "/portal/exceptions/**",
  "/portal/returns/**",
  "/portal/team-performance/**",
  "/portal/audit-history/**",
];

export const ROLES: Record<StaffRole, RoleInfo> = {
  super_admin: {
    label: "Super Admin",
    portal: "admin",
    home: "/admin",
    description: "Full control of the admin portal, including staff accounts.",
    permissions: ["admin.users", "admin.catalogue", "admin.audit"],
    pages: ["/admin/**"],
  },
  catalogue_manager: {
    label: "Catalogue Manager",
    portal: "admin",
    home: "/admin",
    description: "Products, brands, approvals, promotions and stock views.",
    permissions: ["admin.catalogue"],
    pages: [
      "/admin",
      "/admin/catalogue/**",
      "/admin/products/**",
      "/admin/approvals/**",
      "/admin/brands/**",
      "/admin/promotions/**",
      "/admin/inventory/**",
    ],
  },
  support_lead: {
    label: "Support Lead",
    portal: "support",
    home: "/portal/support",
    description: "All support desks, escalations, team reports and audit.",
    permissions: ["support.cases", "support.escalate"],
    pages: [...SUPPORT_PAGES, "/portal/escalations/**", "/portal/team-performance/**", "/portal/audit-history/**"],
  },
  support_agent: {
    label: "Support Agent",
    portal: "support",
    home: "/portal/support",
    description: "Cases, complaints, returns and warranty. No escalations or reports.",
    permissions: ["support.cases"],
    pages: SUPPORT_PAGES,
  },
  finance_manager: {
    label: "Finance Manager",
    portal: "finance",
    home: "/portal/payment-ledger",
    description: "All finance desks, reconciliation sign-off and audit.",
    permissions: ["finance.ledger", "finance.approve"],
    pages: [...FINANCE_PAGES, "/portal/reconciliation-reports/**", "/portal/team-performance/**", "/portal/audit-history/**"],
  },
  finance_executive: {
    label: "Finance Executive",
    portal: "finance",
    home: "/portal/payment-ledger",
    description: "Ledger, refunds, COD and payment exceptions. No reconciliation sign-off.",
    permissions: ["finance.ledger"],
    pages: FINANCE_PAGES,
  },
  operations_manager: {
    label: "Operations Manager",
    portal: "operations",
    home: "/portal",
    description: "Releases shop orders to the warehouse and watches fulfilment.",
    permissions: ["ops.release"],
    pages: OPERATIONS_PAGES,
  },
  warehouse_manager: {
    label: "Warehouse Manager",
    portal: "warehouse",
    home: "/warehouse/dashboard",
    description: "Assigns staff, approves stock adjustments, hands parcels to delivery.",
    permissions: ["wh.assign", "wh.adjust.approve", "wh.handover", "wh.team", "wh.reports", "wh.stock.view"],
    pages: ["/warehouse/**"],
  },
  picker: {
    label: "Picker",
    portal: "warehouse",
    home: "/warehouse/worker/picker/tasks",
    description: "Picks the orders assigned to them.",
    permissions: ["wh.pick"],
    pages: ["/warehouse/worker", "/warehouse/worker/picker/**"],
  },
  packer: {
    label: "Packer",
    portal: "warehouse",
    home: "/warehouse/worker/packer/tasks",
    description: "Packs picked orders assigned to them.",
    permissions: ["wh.pack"],
    pages: ["/warehouse/worker", "/warehouse/worker/packer/**"],
  },
  quality_checker: {
    label: "Quality Checker",
    portal: "warehouse",
    home: "/warehouse/worker/quality-checker/tasks",
    description: "Passes, fails or holds packed orders and inspects returns.",
    permissions: ["wh.qc", "wh.returns.inspect"],
    pages: ["/warehouse/worker", "/warehouse/worker/quality-checker/**", "/warehouse/quality/**"],
  },
  inventory_officer: {
    label: "Inventory Officer",
    portal: "warehouse",
    home: "/warehouse/worker/inventory-officer/tasks",
    description: "Views stock, records adjustments with a reason and runs stock take.",
    permissions: ["wh.stock.view", "wh.stock.adjust", "wh.stocktake"],
    pages: ["/warehouse/worker", "/warehouse/worker/inventory-officer/**", "/warehouse/inventory/**"],
  },
  delivery_partner: {
    label: "Delivery Partner",
    portal: "delivery",
    home: "/delivery-partner/dashboard",
    description: "Delivers parcels handed over by the warehouse.",
    permissions: ["delivery.deliver"],
    pages: ["/delivery-partner/**"],
  },
};

export const ROLE_IDS = Object.keys(ROLES) as StaffRole[];

export interface StaffMember {
  employeeId: string;
  name: string;
  role: StaffRole;
  active: boolean;
  warehouseId?: string;
}

export const STAFF: StaffMember[] = [
  { employeeId: "ADM-001", name: "Dev Kumar", role: "super_admin", active: true },
  { employeeId: "ADM-002", name: "Meera Iyer", role: "catalogue_manager", active: true },
  { employeeId: "SUP-101", name: "Ananya Rao", role: "support_lead", active: true },
  { employeeId: "SUP-102", name: "Rahul Menon", role: "support_agent", active: true },
  { employeeId: "FIN-201", name: "Kavya Nair", role: "finance_manager", active: true },
  { employeeId: "FIN-202", name: "Sanjay Pillai", role: "finance_executive", active: true },
  { employeeId: "OPS-301", name: "Priya Subramanian", role: "operations_manager", active: true },
  { employeeId: "WH-401", name: "Arjun Mehta", role: "warehouse_manager", active: true, warehouseId: DEMO_WAREHOUSE.id },
  { employeeId: "WH-411", name: "Kiran Patel", role: "picker", active: true, warehouseId: DEMO_WAREHOUSE.id },
  { employeeId: "WH-412", name: "Ravi Shankar", role: "picker", active: true, warehouseId: DEMO_WAREHOUSE.id },
  { employeeId: "WH-421", name: "Suresh Babu", role: "packer", active: true, warehouseId: DEMO_WAREHOUSE.id },
  { employeeId: "WH-431", name: "Faisal Khan", role: "quality_checker", active: true, warehouseId: DEMO_WAREHOUSE.id },
  { employeeId: "WH-441", name: "Revathi Krishnan", role: "inventory_officer", active: true, warehouseId: DEMO_WAREHOUSE.id },
  { employeeId: "DL-501", name: "Manoj Kumar", role: "delivery_partner", active: true },
];

/** Admin edits stored on top of STAFF. */
export type StaffOverrides = Record<string, { role?: StaffRole; active?: boolean }>;

export const normaliseEmployeeId = (raw: string) => raw.trim().toUpperCase();

/**
 * Staff known only to the backend (api mode): accounts an admin created after the demo list was
 * written. Filled in when someone signs in, so every lookup below finds them.
 */
const remoteStaff = new Map<string, StaffMember>();

export function registerRemoteStaff(member: StaffMember): void {
  remoteStaff.set(normaliseEmployeeId(member.employeeId), member);
}

export function findStaff(employeeId: string, overrides: StaffOverrides = {}): StaffMember | undefined {
  const id = normaliseEmployeeId(employeeId);
  const base = STAFF.find((s) => s.employeeId === id) ?? remoteStaff.get(id);
  if (!base) return undefined;
  const o = overrides[id];
  return o ? { ...base, ...o } : base;
}

export function staffList(overrides: StaffOverrides = {}): StaffMember[] {
  const all = [...STAFF, ...[...remoteStaff.values()].filter((r) => !STAFF.some((s) => s.employeeId === r.employeeId))];
  return all.map((s) => (overrides[s.employeeId] ? { ...s, ...overrides[s.employeeId] } : s));
}

export const portalOfRole = (role: StaffRole) => ROLES[role].portal;
export const roleHome = (role: StaffRole) => ROLES[role].home;
export const hasPermission = (role: StaffRole, p: Permission) => ROLES[role].permissions.includes(p);

/** Which portal owns a permission. Used by store actions to find the acting session. */
export function portalOfPermission(p: Permission): StaffPortal {
  const role = ROLE_IDS.find((r) => ROLES[r].permissions.includes(p));
  return role ? ROLES[role].portal : "admin";
}

function cleanPath(path: string) {
  const p = path.split(/[?#]/)[0] || "/";
  return p.length > 1 && p.endsWith("/") ? p.slice(0, -1) : p;
}

function matches(pattern: string, path: string) {
  if (pattern.endsWith("/**")) {
    const base = pattern.slice(0, -3);
    return path === base || path.startsWith(base + "/");
  }
  return path === pattern;
}

/** The single page-access rule: may this role open this path? */
export function canOpen(role: StaffRole, path: string): boolean {
  const p = cleanPath(path);
  return ROLES[role].pages.some((pattern) => matches(pattern, p));
}

/**
 * Which portals a path belongs to. Most paths have one; a few /portal pages
 * (team reports, audit history) are shared by Support, Finance and Operations.
 * Returns [] for paths that need no staff login.
 */
export function portalsForPath(path: string): StaffPortal[] {
  const p = cleanPath(path);
  if (p === "/admin" || p.startsWith("/admin/")) return ["admin"];
  if (p === "/warehouse" || p.startsWith("/warehouse/")) return ["warehouse"];
  if (p === "/delivery-partner" || p.startsWith("/delivery-partner/")) return ["delivery"];
  if (p === "/portal" || p.startsWith("/portal/")) {
    const owners = (["support", "finance", "operations"] as const).filter((portal) =>
      ROLE_IDS.some((r) => ROLES[r].portal === portal && canOpen(r, p)),
    );
    return owners.length ? [...owners] : ["operations"];
  }
  return [];
}

export const loginPath = (portal: StaffPortal, next?: string) =>
  `/login/${portal}${next ? `?next=${encodeURIComponent(next)}` : ""}`;

/** A ?next= value is only used when it is a same-site path this role may open. */
export function safeNext(role: StaffRole, next: string | null | undefined): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return null;
  return canOpen(role, next) ? next : null;
}

export type SignInResult =
  | { ok: true; staff: StaffMember; redirect: string }
  | { ok: false; code: "unknown" | "pin" | "portal" | "inactive"; error: string; portal?: StaffPortal };

/** Pure credential check, shared by the login page and tests. */
export function checkCredentials(
  portal: StaffPortal,
  rawId: string,
  pin: string,
  overrides: StaffOverrides = {},
  next?: string | null,
): SignInResult {
  const staff = findStaff(rawId, overrides);
  if (!staff) return { ok: false, code: "unknown", error: "No account with that employee ID." };
  if (pin.trim() !== STAFF_PIN) return { ok: false, code: "pin", error: "Wrong PIN." };
  const owner = portalOfRole(staff.role);
  if (owner !== portal) {
    return { ok: false, code: "portal", portal: owner, error: `This account belongs to the ${PORTALS[owner].label} portal.` };
  }
  if (!staff.active) return { ok: false, code: "inactive", error: "This account is switched off. Ask an admin." };
  return { ok: true, staff, redirect: safeNext(staff.role, next) ?? roleHome(staff.role) };
}
