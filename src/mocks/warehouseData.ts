import type {
  WarehouseFacility,
  WarehouseUser,
  WarehouseOrder,
  WarehouseBin,
  StockMovement,
  StockAdjustment,
  StockTakeCount,
  PickingWave,
  PackingStation,
  QualityInspection,
  WarehouseException,
  CourierPartner,
  CourierHandoverBatch,
  WarehouseAuditEvent,
} from "@/types/warehouse";
import { WAREHOUSE_FACILITIES as MASTER_FACILITIES, MASTER_COURIER_PARTNERS } from "@/data/locations";
import { MASTER_BIN_TEMPLATES } from "@/data/inventory";
import { STAFF, ROLES } from "@/lib/staff";

export const WAREHOUSE_FACILITIES: WarehouseFacility[] = MASTER_FACILITIES;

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

export const INITIAL_ORDERS: WarehouseOrder[] = [];
export const INITIAL_BINS: WarehouseBin[] = MASTER_BIN_TEMPLATES;
export const INITIAL_MOVEMENTS: StockMovement[] = [];
export const INITIAL_ADJUSTMENTS: StockAdjustment[] = [];
export const INITIAL_STOCK_TAKE: StockTakeCount[] = [];
export const INITIAL_PICKING_WAVES: PickingWave[] = [];
export const INITIAL_PACKING_STATIONS: PackingStation[] = [];
export const INITIAL_QC_INSPECTIONS: QualityInspection[] = [];
export const INITIAL_EXCEPTIONS: WarehouseException[] = [];
export const COURIER_PARTNERS: CourierPartner[] = MASTER_COURIER_PARTNERS;
export const INITIAL_COURIER_BATCHES: CourierHandoverBatch[] = [];
export const INITIAL_AUDIT_LOGS: WarehouseAuditEvent[] = [];
