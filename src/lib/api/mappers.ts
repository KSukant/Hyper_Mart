import type {
  HmNotification,
  HmOrder,
  HmOrderLine,
  HmOrderStatus,
  HmPaymentMethod,
  HmPaymentStatus,
  HmRefundStatus,
  HmReturn,
  HmReturnStatus,
  HmStatusHistoryEntry,
  HmSupportCase,
  HmSupportStatus,
} from "@/store/hmTypes";
import type { OrderStatus, SavedAddress } from "@/types";
import type { PlacedOrder } from "@/store/index";
import { getProductById } from "@/lib/catalog";
import { useCatalogApiCache } from "./catalogue";

/** Order lines carry a SKU code only; map it to the storefront's variant key, never show the SKU. */
function orderLineVariantKey(it: { variantKey?: string; skuCode?: string }): string {
  if (it.variantKey) return it.variantKey;
  if (it.skuCode) {
    const cached = useCatalogApiCache.getState().skuByCode[it.skuCode];
    if (cached?.variantKey) return cached.variantKey;
  }
  return "default";
}

/* ── Money conversions (paise <-> whole rupees at the API boundary) ── */

export function paiseToRupees(paise: number | null | undefined): number {
  if (paise == null || Number.isNaN(paise)) return 0;
  return Math.round(paise / 100);
}

export function rupeesToPaise(rupees: number | null | undefined): number {
  if (rupees == null || Number.isNaN(rupees)) return 0;
  return Math.round(rupees * 100);
}

/* ── Date formatting in IST ── */

export function formatIstDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function formatIstTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatIstDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/* ── Status Mapping Tables (backend snake_case -> frontend status enums) ── */

export const BACKEND_TO_HM_ORDER_STATUS: Record<string, HmOrderStatus> = {
  placed: "placed",
  payment_pending: "placed",
  confirmed: "confirmed",
  on_hold: "on_hold",
  released: "released",
  picking: "picking",
  exception: "exception",
  picked: "picked",
  packing: "packing",
  sent_back: "sent_back",
  packed: "packed",
  qc_pending: "qc_pending",
  qc_failed: "qc_failed",
  qc_hold: "qc_hold",
  qc_passed: "qc_passed",
  ready_for_dispatch: "ready_for_dispatch",
  assigned_to_partner: "assigned_to_partner",
  handed_over: "handed_over",
  out_for_delivery: "out_for_delivery",
  delivery_failed: "delivery_failed",
  reattempt_scheduled: "reattempt_scheduled",
  delivered: "delivered",
  cancelled: "cancelled",
  returned_to_warehouse: "returned_to_warehouse",
  rto_received: "returned_to_warehouse",
};

export const BACKEND_TO_LEGACY_ORDER_STATUS: Record<string, OrderStatus> = {
  placed: "placed",
  payment_pending: "placed",
  confirmed: "confirmed",
  on_hold: "confirmed",
  released: "picking",
  picking: "picking",
  exception: "picking",
  picked: "picking",
  packing: "picking",
  sent_back: "picking",
  packed: "packed",
  qc_pending: "packed",
  qc_failed: "packed",
  qc_hold: "packed",
  qc_passed: "packed",
  ready_for_dispatch: "packed",
  assigned_to_partner: "packed",
  handed_over: "packed",
  out_for_delivery: "out_for_delivery",
  delivery_failed: "out_for_delivery",
  reattempt_scheduled: "out_for_delivery",
  delivered: "delivered",
  cancelled: "cancelled",
  returned_to_warehouse: "cancelled",
  rto_received: "cancelled",
};

export const BACKEND_TO_RETURN_STATUS: Record<string, HmReturnStatus> = {
  requested: "requested",
  approved: "approved",
  rejected: "rejected",
  pickup_assigned: "pickup_assigned",
  picked_up: "collected",
  collected: "collected",
  handed_to_warehouse: "handed_to_warehouse",
  inspected_restock: "inspected_accepted",
  inspected_accepted: "inspected_accepted",
  inspected_damaged: "inspected_damaged",
  refunded: "inspected_accepted",
  closed: "inspected_accepted",
};

export const BACKEND_TO_REFUND_STATUS: Record<string, HmRefundStatus> = {
  requested: "requested",
  pending_review: "under_review",
  under_review: "under_review",
  approved: "approved",
  rejected: "rejected",
  processing: "processing",
  successful: "successful",
  failed: "failed",
};

export const BACKEND_TO_SUPPORT_STATUS: Record<string, HmSupportStatus> = {
  open: "open",
  in_progress: "in_progress",
  routed: "routed",
  resolved: "resolved",
  closed: "closed",
};

export function mapOrderStatusToHm(status: string): HmOrderStatus {
  return BACKEND_TO_HM_ORDER_STATUS[status] ?? "placed";
}

export function mapOrderStatusToLegacy(status: string): OrderStatus {
  return BACKEND_TO_LEGACY_ORDER_STATUS[status] ?? "placed";
}

/* ── Backend -> Frontend Record Mappers ── */

export interface BackendOrderPayload {
  orderCode: string;
  status: string;
  paymentMethod: string;
  paymentStatus?: string;
  itemsTotalPaise?: number;
  discountPaise?: number;
  deliveryFeePaise?: number;
  codFeePaise?: number;
  coldChainFeePaise?: number;
  heavyFeePaise?: number;
  payablePaise?: number;
  finalPayablePaise?: number;
  gstTotalPaise?: number;
  cgstPaise?: number;
  sgstPaise?: number;
  pricing?: {
    itemsTotalPaise?: number;
    discountPaise?: number;
    deliveryFeePaise?: number;
    codFeePaise?: number;
    coldChainFeePaise?: number;
    heavyFeePaise?: number;
    payablePaise?: number;
    finalPayablePaise?: number;
    gstIncludedPaise?: number;
  };
  slotCode?: string;
  slotLabel?: string;
  slotDate?: string;
  warehouseCode?: string;
  invoiceNo?: string | null;
  invoiceType?: string | null;
  buyerGstin?: string | null;
  deliveryCode?: string | null;
  substitutionPref?: string | null;
  canCancel?: boolean;
  actions?: import("./orderActions").OrderActionsMap;
  createdAt: string;
  deliveredAt?: string | null;
  paymentExpiresAt?: string | null;
  address?: {
    id?: string;
    label?: string;
    recipientName?: string;
    phone?: string;
    line1?: string;
    line2?: string;
    area?: string;
    city?: string;
    pincode?: string;
  };
  items?: Array<{
    lineCode?: string;
    skuCode: string;
    productId?: string;
    productCode?: string;
    productSlug?: string;
    name?: string;
    productTitle?: string;
    variantKey?: string;
    variantLabel?: string;
    department?: string;
    qty?: number;
    qtyOrdered?: number;
    pickedQty?: number;
    unitPricePaise?: number;
    lineTotalPaise?: number;
    itemStatus?: string;
    isWeighted?: boolean;
    soldByWeight?: boolean;
    orderedWeightGrams?: number | null;
    estimatedWeightGrams?: number | null;
    actualWeightGrams?: number | null;
    serialNumber?: string | null;
    image?: string;
  }>;
  history?: Array<{
    from?: string;
    status: string;
    at: string;
    actorId?: string;
    actorName?: string;
    actorRole?: string;
    note?: string;
  }>;
  timeline?: Array<{
    fromStatus?: string;
    toStatus: string;
    actorRole?: string;
    note?: string;
    at: string;
  }>;
  refunds?: Array<{
    refundCode: string;
    amountPaise: number;
    status: string;
    reason?: string;
  }>;
}

export function mapBackendAddressToSaved(
  addr: NonNullable<BackendOrderPayload["address"]>
): SavedAddress {
  const lbl = addr.label === "Work" || addr.label === "Other" ? addr.label : "Home";
  return {
    id: addr.id ?? "addr-1",
    label: lbl,
    name: addr.recipientName ?? "Customer",
    phone: addr.phone ?? "",
    line1: addr.line1 ?? "",
    line2: addr.line2,
    area: addr.area ?? "",
    city: addr.city ?? "Coimbatore",
    state: "Tamil Nadu",
    pincode: addr.pincode ?? "641004",
  };
}

export function mapBackendOrderToLegacy(raw: BackendOrderPayload, customerId = ""): PlacedOrder {
  const status = mapOrderStatusToLegacy(raw.status);
  const lines = raw.items ?? [];
  const mappedLines: PlacedOrder["lines"] = lines.map((it) => {
    const prodId = it.productId ?? it.productCode ?? it.productSlug ?? it.skuCode;
    const localProd = getProductById(prodId);
    return {
      productId: localProd?.id ?? prodId,
      name: it.productTitle ?? it.name ?? localProd?.name ?? prodId,
      variantKey: orderLineVariantKey(it),
      qty: it.qtyOrdered ?? it.qty ?? 1,
      unitPrice: paiseToRupees(it.unitPricePaise ?? 0),
      lineTotal: paiseToRupees(it.lineTotalPaise ?? (it.unitPricePaise ?? 0) * (it.qtyOrdered ?? it.qty ?? 1)),
      soldByWeight: Boolean(it.isWeighted ?? it.soldByWeight),
      estimatedWeightGrams: it.orderedWeightGrams ?? it.estimatedWeightGrams ?? undefined,
      returnPolicyId: localProd?.returnPolicyId ?? "rp-packed-food",
      returnPolicyVersion: 1,
      serialNo: it.serialNumber ?? undefined,
      lineStatus: status,
    };
  });

  const pr = raw.pricing;
  const addr = mapBackendAddressToSaved(raw.address ?? {});
  const finalRs = paiseToRupees(pr?.finalPayablePaise ?? raw.finalPayablePaise ?? pr?.payablePaise ?? raw.payablePaise ?? 0);
  const payableRs = paiseToRupees(pr?.payablePaise ?? raw.payablePaise ?? pr?.finalPayablePaise ?? raw.finalPayablePaise ?? 0);
  const method: HmPaymentMethod =
    raw.paymentMethod === "cod" ||
    raw.paymentMethod === "card" ||
    raw.paymentMethod === "netbanking" ||
    raw.paymentMethod === "wallet" ||
    raw.paymentMethod === "bank_transfer"
      ? raw.paymentMethod
      : "upi";

  const slotDate =
    raw.slotDate ??
    (raw as { slot?: { date?: string } }).slot?.date ??
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
      raw.createdAt ? new Date(raw.createdAt) : new Date(),
    );
  const slotCode =
    raw.slotCode ?? (raw as { slot?: { code?: string } }).slot?.code ?? "s-15";

  return {
    id: raw.orderCode,
    customerId,
    placedAt: raw.createdAt ?? new Date().toISOString(),
    cityId: "cbe",
    warehouseId: raw.warehouseCode ?? "WH-CBE-01",
    addressId: addr.id,
    invoiceType: raw.invoiceType ?? null,
    buyerGstin: raw.buyerGstin ?? null,
    status,
    lines: mappedLines,
    charges: {
      itemsTotal: paiseToRupees(pr?.itemsTotalPaise ?? raw.itemsTotalPaise ?? 0),
      delivery: paiseToRupees(pr?.deliveryFeePaise ?? raw.deliveryFeePaise ?? 0),
      coldChain: paiseToRupees(pr?.coldChainFeePaise ?? raw.coldChainFeePaise ?? 0),
      heavy: paiseToRupees(pr?.heavyFeePaise ?? raw.heavyFeePaise ?? 0),
      cod: paiseToRupees(pr?.codFeePaise ?? raw.codFeePaise ?? 0),
      discount: paiseToRupees(pr?.discountPaise ?? raw.discountPaise ?? 0),
      total: finalRs || payableRs,
    },
    payment: {
      method,
      status:
        raw.paymentStatus === "captured" || raw.paymentStatus === "successful"
          ? "paid"
          : raw.paymentStatus === "refunded"
            ? "refunded"
            : raw.paymentMethod === "cod"
              ? "cod_due"
              : "pending",
    },
    slot: {
      date: slotDate,
      slotId: slotCode,
      slotLabel: raw.slotLabel ?? (raw as { slot?: { label?: string } }).slot?.label ?? slotCode,
    },
    timeline: (
      raw.timeline?.map((t) => ({
        status: mapOrderStatusToLegacy(t.toStatus),
        at: t.at,
        note: t.note,
      })) ??
      (raw.history ?? []).map((h) => ({
        status: mapOrderStatusToLegacy(h.status),
        at: h.at,
        note: h.note,
      }))
    ),
    shipments: [
      {
        label: "Shipment 1",
        date: slotDate,
        slotLabel: raw.slotLabel ?? slotCode ?? "Delivery Slot",
        productIds: mappedLines.map((l) => l.productId),
      },
    ],
    address: addr,
    refund: raw.refunds?.[0]
      ? {
          amount: raw.refunds.reduce((s, r) => s + paiseToRupees(r.amountPaise), 0),
          expected: "3–5 business days",
          status: raw.refunds[0].status,
        }
      : undefined,
  };
}

export function mapBackendOrderToHm(raw: BackendOrderPayload, customerId = ""): HmOrder {
  const addr = mapBackendAddressToSaved(raw.address ?? {});
  const lines: HmOrderLine[] = (raw.items ?? []).map((it, idx) => {
    const prodId = it.productId ?? it.productCode ?? it.productSlug ?? it.skuCode;
    const localProd = getProductById(prodId);
    const unitRs = paiseToRupees(it.unitPricePaise ?? 0);
    const qty = it.qtyOrdered ?? it.qty ?? 1;
    return {
      lineId: it.lineCode ?? `${raw.orderCode}-L${idx + 1}`,
      productId: localProd?.id ?? prodId,
      sku: it.skuCode,
      barcode: "",
      variantKey: orderLineVariantKey(it),
      department: localProd?.department ?? "food",
      name: it.productTitle ?? it.name ?? localProd?.name ?? it.skuCode,
      image: it.image ?? localProd?.images?.[0]?.src ?? "",
      bin: "",
      serialNo: it.serialNumber ?? undefined,
      handling: localProd?.handling ?? [],
      returnPolicyId: localProd?.returnPolicyId ?? "rp-packed-food",
      returnPolicyVersion: 1,
      qtyOrdered: qty,
      unitPrice: unitRs,
      lineTotal: paiseToRupees(it.lineTotalPaise ?? (it.unitPricePaise ?? 0) * qty),
      soldByWeight: Boolean(it.isWeighted ?? it.soldByWeight),
      estimatedWeightGrams: it.orderedWeightGrams ?? it.estimatedWeightGrams ?? undefined,
      actualWeightGrams: it.actualWeightGrams ?? undefined,
      pickedQty: it.pickedQty ?? qty,
      shortQty: Math.max(0, qty - (it.pickedQty ?? qty)),
      scannedAtPick: false,
      scannedAtPackQty: 0,
      itemStatus: "normal",
    };
  });

  const payable = paiseToRupees(raw.payablePaise ?? 0);
  const finalPayable = paiseToRupees(raw.finalPayablePaise ?? raw.payablePaise ?? 0);
  const method: HmPaymentMethod =
    raw.paymentMethod === "cod" ||
    raw.paymentMethod === "card" ||
    raw.paymentMethod === "netbanking" ||
    raw.paymentMethod === "wallet" ||
    raw.paymentMethod === "bank_transfer"
      ? raw.paymentMethod
      : "upi";
  const paymentStatus: HmPaymentStatus =
    raw.paymentStatus === "captured" || raw.paymentStatus === "successful"
      ? "successful"
      : raw.paymentStatus === "refunded"
        ? "refunded"
        : raw.paymentStatus === "failed"
          ? "failed"
          : "pending";

  const history: HmStatusHistoryEntry[] = (raw.history ?? []).map((h) => ({
    from: h.from ? mapOrderStatusToHm(h.from) : "none",
    to: mapOrderStatusToHm(h.status),
    at: h.at,
    by: h.actorName ?? h.actorId ?? "system",
    role: h.actorRole ?? "system",
    note: h.note,
  }));

  return {
    id: raw.orderCode,
    source: "real",
    customerId,
    customerName: addr.name,
    customerPhone: addr.phone,
    address: addr,
    cityId: "cbe",
    warehouseId: raw.warehouseCode ?? "WH-CBE-01",
    slot: {
      date:
        raw.slotDate ??
        (raw as { slot?: { date?: string } }).slot?.date ??
        new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
          raw.createdAt ? new Date(raw.createdAt) : new Date(),
        ),
      slotId: raw.slotCode ?? (raw as { slot?: { code?: string } }).slot?.code ?? "s-15",
      slotLabel: raw.slotLabel ?? raw.slotCode ?? "Delivery Slot",
    },
    items: lines,
    paymentMethod: method,
    paymentStatus,
    paymentId: "",
    status: mapOrderStatusToHm(raw.status),
    amounts: {
      itemsTotal: paiseToRupees(raw.itemsTotalPaise ?? 0),
      delivery: paiseToRupees(raw.deliveryFeePaise ?? 0),
      coldChain: paiseToRupees(raw.coldChainFeePaise ?? 0),
      heavy: paiseToRupees(raw.heavyFeePaise ?? 0),
      cod: paiseToRupees(raw.codFeePaise ?? 0),
      discount: paiseToRupees(raw.discountPaise ?? 0),
      gstIncluded: paiseToRupees(raw.gstTotalPaise ?? 0),
      payable,
      finalPayable,
    },
    createdAt: raw.createdAt,
    updatedAt: raw.createdAt,
    statusHistory: history,
    deliveryCode: raw.deliveryCode ?? undefined,
    deliveryCodeAttempts: 0,
    deliveryCodeLocked: false,
    notes: [],
  };
}

export function mapBackendNotification(raw: {
  notificationCode: string;
  type?: string;
  message: string;
  link?: string | null;
  read: boolean;
  at: string;
}): HmNotification {
  const mappedType: HmNotification["type"] =
    raw.type === "warning"
      ? "warning"
      : raw.type === "critical" || raw.type === "error"
        ? "critical"
        : raw.type === "action"
          ? "action"
          : "info";

  return {
    id: raw.notificationCode,
    source: "real",
    targetRole: "all",
    type: mappedType,
    message: raw.message,
    link: raw.link ?? "",
    read: raw.read,
    at: raw.at,
  };
}

export function mapBackendReturn(raw: {
  returnCode: string;
  orderCode: string;
  status: string;
  reason: string;
  refundAmountPaise?: number;
  canCancel?: boolean;
  actions?: import("./orderActions").OrderActionsMap;
  createdAt: string;
  items?: Array<{ lineCode: string; skuCode: string; qty: number }>;
}): HmReturn {
  return {
    id: raw.returnCode,
    source: "real",
    orderId: raw.orderCode,
    lineIds: (raw.items ?? []).map((it) => it.lineCode),
    customerId: "",
    status: BACKEND_TO_RETURN_STATUS[raw.status] ?? "requested",
    reason: raw.reason,
    amount: paiseToRupees(raw.refundAmountPaise ?? 0),
    createdAt: raw.createdAt,
    updatedAt: undefined,
  } as HmReturn;
}

const SUPPORT_CATEGORY_MAP: Record<string, HmSupportCase["category"]> = {
  damaged_item: "Quality",
  missing_item: "Complaint",
  wrong_item: "Complaint",
  quality_complaint: "Quality",
  late_delivery: "Delivery",
  payment_issue: "Payment",
  other: "Other",
};

export function mapBackendSupportCase(raw: {
  caseCode: string;
  orderCode?: string | null;
  category: string;
  status: string;
  canCancel?: boolean;
  actions?: import("./orderActions").OrderActionsMap;
  createdAt: string;
  messages?: Array<{
    messageCode?: string;
    senderType?: string;
    authorRole?: string;
    senderName?: string;
    body: string;
    internal?: boolean;
    at: string;
  }>;
}): HmSupportCase {
  return {
    id: raw.caseCode,
    source: "real",
    orderId: raw.orderCode ?? "",
    customerId: "",
    customerName: "You",
    customerPhone: "",
    category: SUPPORT_CATEGORY_MAP[raw.category] ?? "Other",
    priority: "Medium",
    status: BACKEND_TO_SUPPORT_STATUS[raw.status] ?? "open",
    createdAt: raw.createdAt,
    slaDueAt: raw.createdAt,
    messages: (raw.messages ?? []).map((m, idx) => {
      const sender = m.senderType ?? m.authorRole ?? "customer";
      return {
        id: m.messageCode ?? `${raw.caseCode}-M${idx + 1}`,
        senderId: sender,
        senderName: m.senderName ?? (sender === "customer" ? "You" : "Support"),
        senderRole: sender === "customer" ? "customer" : "support_agent",
        visibility: m.internal ? "internal" : "customer",
        body: m.body,
        at: m.at,
      };
    }),
  };
}
