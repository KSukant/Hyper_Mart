export * from "@/lib/staff";

import type { WarehouseUser } from "@/types/warehouse";
import { STAFF, ROLES } from "@/lib/staff";

export const WAREHOUSE_USERS: WarehouseUser[] = STAFF.filter(
  (s) => ROLES[s.role].portal === "warehouse"
).map((s) => ({
  id: s.employeeId,
  name: s.name,
  email: `${s.employeeId.toLowerCase()}@hypermart.local`,
  role:
    s.role === "warehouse_manager"
      ? "manager"
      : s.role === "quality_checker"
      ? "quality_checker"
      : s.role === "inventory_officer"
      ? "inventory_officer"
      : s.role === "packer"
      ? "packer"
      : "picker",
  roleLabel: ROLES[s.role].label,
  avatar: s.name
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase(),
  employeeBadge: s.employeeId,
  shift: "Active Shift (IST)",
  station: ROLES[s.role].label,
  battery: 100,
  wifi: "excellent",
}));
