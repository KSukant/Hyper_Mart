/**
 * Backend (staff endpoints) -> the Hm* records the portal pages already read.
 * Money arrives in paise and goes out in whole rupees; statuses keep the backend's vocabulary.
 */
import { SKU_CATALOG } from "@/data/catalog";
import { getProductById } from "@/lib/catalog";
import { deliverySlots } from "@/mocks";
import type { SavedAddress } from "@/types";
import type {
  HmCodCollection,
  HmDeliveryAssignment,
  HmItemStatus,
  HmNotification,
  HmOrder,
  HmOrderLine,
  HmPackage,
  HmPackingTask,
  HmPaymentMethod,
  HmPaymentStatus,
  HmPickingTask,
  HmQcTask,
  HmStockAdjustment,
  HmStockMovement,
  HmStockMovementReason,
  HmStockRecord,
  HmStockState,
} from "@/store/hmTypes";
import { useCatalogApiCache } from "./catalogue";
import { mapOrderStatusToHm, paiseToRupees } from "./mappers";

/* ── Backend payloads ── */

export interface BSlot {
  date: string;
  code: string;
}

export interface BOrderLine {
  lineCode: string;
  skuCode: string;
  productSlug?: string;
  name: string;
  department?: string;
  qtyOrdered: number;
  unitPricePaise: number;
  lineTotalPaise: number;
  soldByWeight?: boolean;
  estimatedWeightGrams?: number | null;
  returnPolicyCode?: string;
  itemStatus?: string;
  barcode?: string;
  pickedQty?: number;
  shortQty?: number;
  shortReason?: string | null;
  packedQty?: number;
  actualWeightGrams?: number | null;
}

export interface BOpsOrderSummary {
  orderCode: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  releaseEligible?: boolean;
  payablePaise?: number;
  warehouseCode?: string;
  slot: BSlot;
  customer?: { name?: string; phone?: string; masked?: boolean };
  createdAt?: string;
}

export interface BOpsOrderDetail {
  orderCode: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  cityCode?: string;
  warehouseCode?: string;
  slot: BSlot;
  customer?: { name?: string; phone?: string; masked?: boolean };
  address?: { label?: string; area?: string; city?: string; pincode?: string; summary?: string };
  pricing?: {
    itemsTotalPaise?: number;
    deliveryFeePaise?: number;
    coldChainFeePaise?: number;
    heavyFeePaise?: number;
    codFeePaise?: number;
    discountPaise?: number;
    gstIncludedPaise?: number;
    payablePaise?: number;
    finalPayablePaise?: number;
  };
  items?: BOrderLine[];
  timeline?: Array<{ fromStatus?: string; toStatus: string; actorRole?: string; note?: string | null; at: string }>;
  payments?: Array<{ paymentCode: string; method: string; amountPaise: number; status: string; reference?: string }>;
  notes?: unknown[];
  deliveryCodeLocked?: boolean;
  deliveryPartner?: { firstName?: string; partnerCode?: string; assignmentCode?: string; status?: string } | null;
  cancellation?: { reason?: string; by?: string; role?: string; at?: string } | null;
  placedAt?: string;
  releaseEligible?: boolean;
}

export interface BTaskLine {
  lineCode: string;
  skuCode: string;
  barcode: string;
  name: string;
  binCode?: string;
  requiredQty: number;
  pickedQty?: number;
  packedQty?: number;
  shortQty?: number;
  soldByWeight?: boolean;
  estimatedWeightGrams?: number | null;
  actualWeightGrams?: number | null;
  itemStatus?: string;
}

export interface BPackageRow {
  packageCode: string;
  sequence: number;
  packagingType: string;
  weightKg: number;
  labelPrinted?: boolean;
  items: Array<{ lineCode: string; qty: number }>;
}

export interface BPickTask {
  taskCode: string;
  orderCode: string;
  warehouseCode?: string;
  assignedTo?: string | null;
  status: string;
  slot: BSlot;
  substitutionPref?: string;
  startedAt?: string | null;
  completedAt?: string | null;
  lines?: BTaskLine[];
}

export interface BPackTask {
  taskCode: string;
  orderCode: string;
  warehouseCode?: string;
  assignedTo?: string | null;
  status: string;
  slot: BSlot;
  startedAt?: string | null;
  completedAt?: string | null;
  lines?: BTaskLine[];
  packages?: BPackageRow[];
}

export interface BQcTask {
  qcCode: string;
  orderCode: string;
  warehouseCode?: string;
  assignedTo?: string | null;
  status: string;
  slot: BSlot;
  invoiceNo?: string | null;
  lines?: BTaskLine[];
  packages?: BPackageRow[];
}

export interface BDeliveryRow {
  assignmentCode: string;
  assignmentStatus: string;
  orderCode: string;
  orderStatus: string;
  warehouseCode?: string;
  slot: BSlot;
  packageCodes: string[];
  paymentMethod: string;
  codDuePaise: number;
  customer?: { name?: string; phone?: string; masked?: boolean };
  address?: {
    area?: string;
    city?: string;
    label?: string;
    line1?: string;
    line2?: string | null;
    phone?: string;
    pincode?: string;
    landmark?: string | null;
    recipientName?: string;
  };
  assignedAt?: string;
  startedAt?: string | null;
  completedAt?: string | null;
  partnerCode?: string;
  failureReason?: string | null;
  attemptsLeft?: number;
  locked?: boolean;
}

export interface BDispatchRow {
  orderCode: string;
  status: string;
  warehouseCode?: string;
  slot: BSlot;
  area?: string;
  pincode?: string;
  addressSummary?: string;
  paymentMethod: string;
  finalPayablePaise: number;
  packageCodes: string[];
  assignment?: { assignmentCode?: string; partnerCode?: string; status?: string } | null;
}

export interface BStockRow {
  skuCode: string;
  skuName: string;
  barcode: string;
  productCode?: string;
  department: string;
  warehouseCode: string;
  onHand: number;
  reserved: number;
  picked: number;
  packed: number;
  damaged: number;
  available: number;
  reorderLevel: number;
  isLowStock?: boolean;
}

export interface BMovement {
  movementCode: string;
  skuCode: string;
  warehouseCode: string;
  qty: number;
  fromState: string;
  toState: string;
  reason: string;
  referenceCode?: string;
  actorId?: string;
  createdAt: string;
}

export interface BAdjustment {
  adjustmentCode: string;
  skuCode: string;
  warehouseCode: string;
  qtyDelta: number;
  reason: string;
  status: string;
  requestedBy: string;
  requestedAt?: string;
  createdAt?: string;
  decidedBy?: string | null;
  decidedAt?: string | null;
  decisionNote?: string | null;
}

export interface BCodRow {
  orderCode: string;
  expectedPaise: number;
  collectedPaise: number;
  differencePaise: number;
  reason?: string;
  status: string;
  collectedAt: string;
  depositCode?: string | null;
}

export interface BStaffNotification {
  notificationCode: string;
  eventType: string;
  entityCode?: string | null;
  type?: string;
  message: string;
  link?: string | null;
  warehouseCode?: string | null;
  read: boolean;
  at: string;
}

/* ── SKU lookups (catalogue cache first, then the bundled master data) ── */

export interface SkuInfo {
  productId: string;
  variantKey: string;
  name: string;
  department: HmOrderLine["department"];
  image: string;
  barcode: string;
  skuKey: string;
}

export function skuInfo(skuCode: string, fallbackName = ""): SkuInfo {
  const master = SKU_CATALOG.find((s) => s.skuCode === skuCode);
  const cached = useCatalogApiCache.getState().skuByCode[skuCode];
  const productId = cached?.productId ?? master?.productId ?? skuCode;
  const variantKey = cached?.variantKey ?? master?.variantKey ?? "default";
  const product = getProductById(productId);
  return {
    productId,
    variantKey,
    name: master?.skuName ?? product?.name ?? fallbackName ?? skuCode,
    department: (master?.department ?? product?.department ?? "food") as HmOrderLine["department"],
    image: master?.image ?? product?.images?.[0]?.src ?? "",
    barcode: master?.barcode ?? "",
    skuKey: `${productId}:${variantKey}`,
  };
}

/* ── Orders ── */

export function slotLabelFor(code: string): string {
  return deliverySlots.find((s) => s.id === code)?.label ?? code;
}

function mapPaymentMethod(m: string): HmPaymentMethod {
  return m === "cod" || m === "card" || m === "netbanking" || m === "wallet" ? m : "upi";
}

function mapPaymentStatus(s: string): HmPaymentStatus {
  switch (s) {
    case "successful":
    case "captured":
    case "paid":
      return "successful";
    case "failed":
      return "failed";
    case "refunded":
      return "refunded";
    case "partially_refunded":
      return "partially_refunded";
    case "initiated":
      return "initiated";
    default:
      return "pending";
  }
}

const ITEM_STATUSES: HmItemStatus[] = ["normal", "short_picked", "damaged", "cancelled", "substituted", "weight_adjusted"];

function emptyAddress(area = "", city = "", pincode = "", name = "", phone = "", label = "Home"): SavedAddress {
  return {
    id: "",
    label: (label === "Work" || label === "Other" ? label : "Home") as SavedAddress["label"],
    name,
    phone,
    line1: area ? `${area}` : "",
    area,
    city,
    pincode,
  } as SavedAddress;
}

export function mapOrderLine(it: BOrderLine, orderCode: string, idx: number): HmOrderLine {
  const info = skuInfo(it.skuCode, it.name);
  const product = getProductById(info.productId);
  const qty = it.qtyOrdered;
  const status = (ITEM_STATUSES as string[]).includes(it.itemStatus ?? "") ? (it.itemStatus as HmItemStatus) : "normal";
  return {
    lineId: it.lineCode || `${orderCode}-L${idx + 1}`,
    productId: info.productId,
    sku: it.skuCode,
    barcode: it.barcode ?? info.barcode,
    variantKey: info.variantKey,
    department: info.department,
    name: it.name || info.name,
    image: info.image,
    bin: "",
    handling: product?.handling ?? [],
    returnPolicyId: it.returnPolicyCode ?? product?.returnPolicyId ?? "rp-packed-food",
    returnPolicyVersion: 1,
    qtyOrdered: qty,
    unitPrice: paiseToRupees(it.unitPricePaise),
    lineTotal: paiseToRupees(it.lineTotalPaise),
    soldByWeight: Boolean(it.soldByWeight),
    estimatedWeightGrams: it.estimatedWeightGrams ?? undefined,
    actualWeightGrams: it.actualWeightGrams ?? undefined,
    pickedQty: it.pickedQty ?? 0,
    shortQty: it.shortQty ?? 0,
    shortReason: it.shortReason ?? undefined,
    scannedAtPick: (it.pickedQty ?? 0) > 0 && (it.pickedQty ?? 0) + (it.shortQty ?? 0) >= qty,
    scannedAtPackQty: it.packedQty ?? 0,
    itemStatus: status,
  };
}

/** A queue row (no lines yet). The detail call replaces it. */
export function mapOpsOrderSummary(raw: BOpsOrderSummary): HmOrder {
  const cust = raw.customer ?? {};
  const created = raw.createdAt ?? new Date().toISOString();
  return {
    id: raw.orderCode,
    source: "real",
    customerId: "",
    customerName: cust.name ?? "Customer",
    customerPhone: cust.phone ?? "",
    address: emptyAddress("", "", "", cust.name ?? "", cust.phone ?? ""),
    cityId: "cbe",
    warehouseId: raw.warehouseCode ?? "wh-cbe-01",
    slot: { date: raw.slot.date, slotId: raw.slot.code, slotLabel: slotLabelFor(raw.slot.code) },
    items: [],
    paymentMethod: mapPaymentMethod(raw.paymentMethod),
    paymentStatus: mapPaymentStatus(raw.paymentStatus),
    paymentId: "",
    status: mapOrderStatusToHm(raw.status),
    amounts: {
      itemsTotal: 0,
      delivery: 0,
      coldChain: 0,
      heavy: 0,
      cod: 0,
      discount: 0,
      gstIncluded: 0,
      payable: paiseToRupees(raw.payablePaise ?? 0),
      finalPayable: paiseToRupees(raw.payablePaise ?? 0),
    },
    createdAt: created,
    updatedAt: created,
    statusHistory: [],
    deliveryCodeAttempts: 0,
    deliveryCodeLocked: false,
    notes: [],
    releaseEligible: raw.releaseEligible,
  };
}

export function mapOpsOrderDetail(raw: BOpsOrderDetail): HmOrder {
  const cust = raw.customer ?? {};
  const a = raw.address ?? {};
  const p = raw.pricing ?? {};
  const history = raw.timeline ?? [];
  const last = history[history.length - 1];
  const items = (raw.items ?? []).map((it, i) => mapOrderLine(it, raw.orderCode, i));
  return {
    id: raw.orderCode,
    source: "real",
    customerId: "",
    customerName: cust.name ?? "Customer",
    customerPhone: cust.phone ?? "",
    address: {
      ...emptyAddress(a.area ?? "", a.city ?? "", a.pincode ?? "", cust.name ?? "", cust.phone ?? "", a.label),
      line1: a.summary ?? a.area ?? "",
    },
    cityId: raw.cityCode ?? "cbe",
    warehouseId: raw.warehouseCode ?? "wh-cbe-01",
    slot: { date: raw.slot.date, slotId: raw.slot.code, slotLabel: slotLabelFor(raw.slot.code) },
    items,
    paymentMethod: mapPaymentMethod(raw.paymentMethod),
    paymentStatus: mapPaymentStatus(raw.paymentStatus),
    paymentId: raw.payments?.[0]?.paymentCode ?? "",
    status: mapOrderStatusToHm(raw.status),
    amounts: {
      itemsTotal: paiseToRupees(p.itemsTotalPaise),
      delivery: paiseToRupees(p.deliveryFeePaise),
      coldChain: paiseToRupees(p.coldChainFeePaise),
      heavy: paiseToRupees(p.heavyFeePaise),
      cod: paiseToRupees(p.codFeePaise),
      discount: paiseToRupees(p.discountPaise),
      gstIncluded: paiseToRupees(p.gstIncludedPaise),
      payable: paiseToRupees(p.payablePaise),
      finalPayable: paiseToRupees(p.finalPayablePaise ?? p.payablePaise),
    },
    createdAt: raw.placedAt ?? history[0]?.at ?? new Date().toISOString(),
    updatedAt: last?.at ?? raw.placedAt ?? new Date().toISOString(),
    statusHistory: history.map((h) => ({
      from: h.fromStatus && h.fromStatus !== "new" ? mapOrderStatusToHm(h.fromStatus) : "none",
      to: mapOrderStatusToHm(h.toStatus),
      at: h.at,
      by: h.actorRole ?? "system",
      role: h.actorRole ?? "system",
      note: h.note ?? undefined,
    })),
    cancellation: raw.cancellation?.reason
      ? {
          by: raw.cancellation.by ?? "",
          role: raw.cancellation.role ?? "",
          reason: raw.cancellation.reason,
          at: raw.cancellation.at ?? "",
        }
      : undefined,
    assignedPartnerId: raw.deliveryPartner?.partnerCode,
    deliveryCodeAttempts: 0,
    // Locked after 5 wrong codes; only the flag is shown, never the code itself.
    deliveryCodeLocked: Boolean(raw.deliveryCodeLocked),
    notes: (raw.notes ?? []).map((n) => (typeof n === "string" ? n : JSON.stringify(n))),
  };
}

/* ── Tasks ── */

function mapTaskStatus<T extends string>(s: string, allowed: readonly T[], fallback: T): T {
  return (allowed as readonly string[]).includes(s) ? (s as T) : fallback;
}

export function mapPickTask(raw: BPickTask): HmPickingTask {
  return {
    id: raw.taskCode,
    source: "real",
    orderId: raw.orderCode,
    warehouseId: raw.warehouseCode ?? "wh-cbe-01",
    assignedTo: raw.assignedTo ?? undefined,
    status: mapTaskStatus(raw.status, ["unassigned", "assigned", "in_progress", "completed", "blocked"] as const, "unassigned"),
    createdAt: raw.startedAt ?? new Date().toISOString(),
    startedAt: raw.startedAt ?? undefined,
    completedAt: raw.completedAt ?? undefined,
    completedBy: raw.status === "completed" ? (raw.assignedTo ?? undefined) : undefined,
  };
}

export function mapPackTask(raw: BPackTask): HmPackingTask {
  const status = raw.status === "pending" ? "unassigned" : raw.status;
  return {
    id: raw.taskCode,
    source: "real",
    orderId: raw.orderCode,
    warehouseId: raw.warehouseCode ?? "wh-cbe-01",
    assignedTo: raw.assignedTo ?? undefined,
    status: mapTaskStatus(status, ["unassigned", "assigned", "in_progress", "completed", "sent_back"] as const, "unassigned"),
    createdAt: raw.startedAt ?? new Date().toISOString(),
    startedAt: raw.startedAt ?? undefined,
    completedAt: raw.completedAt ?? undefined,
    completedBy: raw.status === "completed" ? (raw.assignedTo ?? undefined) : undefined,
  };
}

export function mapQcTask(raw: BQcTask): HmQcTask {
  return {
    id: raw.qcCode,
    source: "real",
    orderId: raw.orderCode,
    warehouseId: raw.warehouseCode ?? "wh-cbe-01",
    assignedTo: raw.assignedTo ?? undefined,
    status: mapTaskStatus(raw.status, ["pending", "assigned", "passed", "failed", "hold"] as const, "pending"),
    checklist: [],
    invoiceNo: raw.invoiceNo ?? undefined,
    createdAt: new Date().toISOString(),
  };
}

export function mapPackages(orderCode: string, rows: BPackageRow[], lineByCode: Map<string, string>): HmPackage[] {
  return rows.map((r) => ({
    id: r.packageCode,
    source: "real",
    orderId: orderCode,
    sequence: r.sequence,
    itemLineIds: r.items.map((i) => lineByCode.get(i.lineCode) ?? i.lineCode),
    packagingType: (r.packagingType as HmPackage["packagingType"]) ?? "Box S",
    weightKg: r.weightKg,
    checklist: [],
    labelPrinted: Boolean(r.labelPrinted),
    sealed: Boolean(r.labelPrinted),
  }));
}

/* ── Delivery ── */

const DELIVERY_STATUSES: HmDeliveryAssignment["status"][] = [
  "assigned",
  "accepted",
  "rejected",
  "handed_over",
  "out_for_delivery",
  "delivered",
  "failed",
  "reattempt_scheduled",
  "returned_to_warehouse",
];

export function mapDeliveryRow(raw: BDeliveryRow, partnerId: string): HmDeliveryAssignment {
  const status = (DELIVERY_STATUSES as string[]).includes(raw.assignmentStatus)
    ? (raw.assignmentStatus as HmDeliveryAssignment["status"])
    : "assigned";
  // After handover the order is "handed_over" while the assignment still reads "accepted".
  const effective = raw.orderStatus === "handed_over" && status === "accepted" ? "handed_over" : status;
  return {
    id: raw.assignmentCode,
    source: "real",
    orderId: raw.orderCode,
    warehouseId: raw.warehouseCode ?? "wh-cbe-01",
    partnerId: raw.partnerCode ?? partnerId,
    status: effective,
    packageIds: raw.packageCodes,
    collectedPackageIds: effective === "assigned" || effective === "accepted" ? [] : raw.packageCodes,
    codExpected: paiseToRupees(raw.codDuePaise),
    attempts: [],
    failureReason: raw.failureReason ?? undefined,
    assignedAt: raw.assignedAt ?? new Date().toISOString(),
    updatedAt: raw.completedAt ?? raw.startedAt ?? raw.assignedAt ?? new Date().toISOString(),
  };
}

export function mapDeliveryOrder(raw: BDeliveryRow): HmOrder {
  const cust = raw.customer ?? {};
  const a = raw.address ?? {};
  const name = a.recipientName ?? cust.name ?? "Customer";
  const phone = a.phone ?? cust.phone ?? "";
  return {
    ...mapOpsOrderSummary({
      orderCode: raw.orderCode,
      status: raw.orderStatus,
      paymentMethod: raw.paymentMethod,
      paymentStatus: raw.paymentMethod === "cod" ? "pending" : "successful",
      payablePaise: raw.codDuePaise,
      warehouseCode: raw.warehouseCode,
      slot: raw.slot,
      customer: { name, phone },
    }),
    address: {
      ...emptyAddress(a.area ?? "", a.city ?? "", a.pincode ?? "", name, phone, a.label),
      line1: a.line1 ?? a.area ?? "",
      line2: a.line2 ?? undefined,
    } as SavedAddress,
    customerName: name,
    customerPhone: phone,
    assignedPartnerId: raw.partnerCode,
    deliveryCodeLocked: Boolean(raw.locked),
    amounts: {
      itemsTotal: 0,
      delivery: 0,
      coldChain: 0,
      heavy: 0,
      cod: 0,
      discount: 0,
      gstIncluded: 0,
      payable: paiseToRupees(raw.codDuePaise),
      finalPayable: paiseToRupees(raw.codDuePaise),
    },
  };
}

/* ── Inventory ── */

export function mapStockRow(raw: BStockRow): HmStockRecord {
  const info = skuInfo(raw.skuCode, raw.skuName);
  return {
    sku: info.skuKey,
    skuCode: raw.skuCode,
    productId: info.productId,
    variantKey: info.variantKey,
    warehouseId: raw.warehouseCode,
    barcode: raw.barcode,
    name: raw.skuName,
    department: (raw.department as HmStockRecord["department"]) ?? info.department,
    image: info.image,
    bin: "",
    aisle: "",
    zone: "",
    onHand: raw.onHand,
    reserved: raw.reserved,
    picked: raw.picked,
    packed: raw.packed,
    damaged: raw.damaged,
    reorderLevel: raw.reorderLevel,
  };
}

const STOCK_STATES: HmStockState[] = ["available", "reserved", "picked", "packed", "sold", "damaged", "onHand"];
const MOVEMENT_REASONS: HmStockMovementReason[] = [
  "reserved",
  "released",
  "picked",
  "packed",
  "dispatched",
  "returned",
  "damaged",
  "received",
  "adjustment",
];

export function mapMovement(raw: BMovement): HmStockMovement {
  const state = (s: string): HmStockState => ((STOCK_STATES as string[]).includes(s) ? (s as HmStockState) : "onHand");
  return {
    id: raw.movementCode,
    source: "real",
    sku: skuInfo(raw.skuCode).skuKey,
    warehouseId: raw.warehouseCode,
    qty: raw.qty,
    fromState: state(raw.fromState),
    toState: state(raw.toState),
    reason: (MOVEMENT_REASONS as string[]).includes(raw.reason) ? (raw.reason as HmStockMovementReason) : "adjustment",
    reference: raw.referenceCode ?? "",
    by: raw.actorId ?? "system",
    at: raw.createdAt,
  };
}

export function mapAdjustment(raw: BAdjustment): HmStockAdjustment {
  return {
    id: raw.adjustmentCode,
    sku: skuInfo(raw.skuCode).skuKey,
    warehouseId: raw.warehouseCode,
    qtyDelta: raw.qtyDelta,
    reason: raw.reason,
    status: raw.status === "approved" || raw.status === "rejected" ? raw.status : "pending",
    requestedBy: raw.requestedBy,
    requestedAt: raw.requestedAt ?? raw.createdAt ?? new Date().toISOString(),
    decidedBy: raw.decidedBy ?? undefined,
    decidedAt: raw.decidedAt ?? undefined,
    decisionNote: raw.decisionNote ?? undefined,
  };
}

/* ── COD & notifications ── */

export function mapCodRow(raw: BCodRow, partnerId: string): HmCodCollection {
  const status = (["recorded", "deposit_submitted", "verified", "settled", "mismatch"] as const).includes(
    raw.status as "recorded",
  )
    ? (raw.status as HmCodCollection["status"])
    : "recorded";
  return {
    id: `COL-${raw.orderCode}`,
    source: "real",
    orderId: raw.orderCode,
    partnerId,
    expected: paiseToRupees(raw.expectedPaise),
    collected: paiseToRupees(raw.collectedPaise),
    difference: paiseToRupees(raw.differencePaise),
    reason: raw.reason,
    at: raw.collectedAt,
    status,
    depositId: raw.depositCode ?? undefined,
  };
}

export function mapStaffNotification(raw: BStaffNotification): HmNotification {
  const type = raw.type === "action" || raw.type === "warning" || raw.type === "critical" ? raw.type : "info";
  return {
    id: raw.notificationCode,
    source: "real",
    type,
    message: raw.message,
    link: raw.link ?? "",
    read: raw.read,
    at: raw.at,
  };
}
