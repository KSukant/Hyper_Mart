import { bulkReleaseOrdersApi, cancelOrderStaffApi, holdOrderApi, releaseOrderApi } from "./staffActions";
import { allocateId, availableOf, broadcastHmChange, toLegacyPlacedOrder, useHm } from "@/store/hm";
import type { HmActor, HmOrder, HmOrderLine, HmPayment, HmStockMovement } from "@/store/hmTypes";
import { evaluateReleaseChecklist, getActiveSeedContext, performAction } from "@/lib/orderFlow";
import { getPincodeArea, getProductById, getReturnPolicy, skuCodeForProduct } from "@/lib/catalog";
import { getCartCharges, codBlockReason } from "@/lib/delivery";
import { getPrice } from "@/lib/pricing";
import { deliverySlots, demoCustomers } from "@/mocks";
import { barcodeForProduct, binCodeForProduct } from "@/data/inventory";
import { isoDay } from "@/lib/format";
import { useOrders, type PlacedOrder } from "@/store";
import type { CartItem, SavedAddress } from "@/types";
import { apiRequest, isApiDataSource, withDataSource } from "./http";
import { cancelMyOrderApi, fetchMyOrderDetailApi } from "./customerOrders";
import type { ApiResult } from "./types";

export interface PlaceOrderInput {
  customerId?: string;
  items: CartItem[];
  pincode: string;
  cityId: string;
  isMember: boolean;
  paymentMethod: "upi" | "card" | "netbanking" | "wallet" | "cod";
  upiId?: string;
  address: SavedAddress;
  slot?: { date: string; slotId: string };
  gift?: { recipientName: string; message: string; hidePrice: boolean };
  installationSlot?: string;
}

export interface PlaceOrderOutput {
  hmOrder: HmOrder;
  placedOrder: PlacedOrder;
  paymentStatus: "paid" | "cod_due" | "pending";
  paymentReference?: string;
}

// Simulated gateway approval for local development — replace with Razorpay in backend phase.
function verifyPrepaidGateway(
  method: PlaceOrderInput["paymentMethod"],
  upiId: string | undefined,
  countersRef: { next: (p: string) => string }
): { ok: true; paymentStatus: "paid" | "cod_due" | "pending"; reference: string } | { ok: false; error: string } {
  if (method === "cod") {
    return { ok: true, paymentStatus: "cod_due", reference: countersRef.next("CODREF") };
  }
  if (method === "upi") {
    const handle = (upiId || "").trim().toLowerCase();
    if (!handle || !/^[\w.-]+@[\w]+$/.test(handle)) {
      return { ok: false, error: "Please enter a valid UPI ID (e.g. yourname@bank)." };
    }
    if (handle === "fail@upi") {
      return { ok: false, error: "Payment declined: Bank rejected UPI transaction." };
    }
    if (handle === "pending@upi") {
      return { ok: true, paymentStatus: "pending", reference: countersRef.next("UPIPND") };
    }
    return { ok: true, paymentStatus: "paid", reference: countersRef.next("UPI") };
  }
  return { ok: true, paymentStatus: "paid", reference: countersRef.next("TXN") };
}

export async function placeOrder(input: PlaceOrderInput): Promise<ApiResult<PlaceOrderOutput>> {
  const { items, pincode, cityId, isMember, paymentMethod, upiId, address, slot, gift, installationSlot } = input;
  if (!items || !items.length) {
    return { ok: false, error: { code: "VALIDATION_ERROR", message: "Your cart is empty." } };
  }
  if (!address || !address.name?.trim() || !address.line1?.trim()) {
    return { ok: false, error: { code: "VALIDATION_ERROR", message: "Valid delivery address is required." } };
  }
  const pin = pincode || address.pincode;
  const area = getPincodeArea(pin);
  if (!area.serviceable || !area.warehouseId) {
    return {
      ok: false,
      error: { code: "VALIDATION_ERROR", message: `Delivery to pincode ${pin} is currently not serviceable.` },
    };
  }

  const seedCtx = getActiveSeedContext();
  const isSample = seedCtx?.source === "sample";
  const warehouseId = area.warehouseId;
  const nowDate = seedCtx ? new Date(seedCtx.at) : new Date();
  const nowIso = nowDate.toISOString();
  const pricingNow = Date.now();
  const state = useHm.getState();

  // Recompute charges using canonical pricing helpers (integer rupees)
  const charges = getCartCharges(items, area, cityId, isMember, pricingNow, {
    cod: paymentMethod === "cod",
    giftWrap: Boolean(gift && gift.recipientName),
    installation: Boolean(installationSlot),
  });
  if (charges.belowMinimum > 0) {
    return {
      ok: false,
      error: { code: "VALIDATION_ERROR", message: "Order total is below the minimum order threshold of ₹99." },
    };
  }
  if (paymentMethod === "cod") {
    const block = codBlockReason(items, charges.total, cityId, pricingNow);
    if (block) {
      return { ok: false, error: { code: "VALIDATION_ERROR", message: block } };
    }
  }

  // Re-read LATEST stock inside state and check aggregate qty per SKU (prevents race across concurrent requests / duplicate cart lines)
  const neededByKey = new Map<string, { qty: number; productName: string; productId: string; variantKey: string }>();
  for (const it of items) {
    const p = getProductById(it.productId);
    if (!p) {
      return { ok: false, error: { code: "NOT_FOUND", message: `Product ${it.productId} not found.` } };
    }
    const cleanKey = it.variantKey === "default" ? "default" : it.variantKey.replace(/\|rental$/, "");
    const mapKey = `${p.id}:${cleanKey}`;
    const prevNeed = neededByKey.get(mapKey);
    neededByKey.set(mapKey, {
      qty: (prevNeed?.qty ?? 0) + it.qty,
      productName: p.name,
      productId: p.id,
      variantKey: cleanKey,
    });
  }

  for (const req of neededByKey.values()) {
    const stockRow = state.stock.find(
      (r) => r.warehouseId === warehouseId && r.productId === req.productId && r.variantKey === req.variantKey
    );
    if (!stockRow) {
      return {
        ok: false,
        error: { code: "OUT_OF_STOCK", message: `"${req.productName}" is not stocked in your city.` },
      };
    }
    const avail = availableOf(stockRow);
    if (avail === 0) {
      return {
        ok: false,
        error: { code: "OUT_OF_STOCK", message: `"${req.productName}" is out of stock.` },
      };
    }
    if (avail < req.qty) {
      return {
        ok: false,
        error: {
          code: "OUT_OF_STOCK",
          message: `Only ${avail} unit${avail === 1 ? "" : "s"} of "${req.productName}" left.`,
        },
      };
    }
  }

  let counters = state.counters;
  const nextId = (prefix: string) => {
    const res = allocateId(counters, prefix, nowDate);
    counters = res.nextCounters;
    return res.id;
  };

  const gw = verifyPrepaidGateway(paymentMethod, upiId, { next: nextId });
  if (!gw.ok) {
    return { ok: false, error: { code: "VALIDATION_ERROR", message: gw.error } };
  }

  const orderId = nextId("HM");
  const paymentId = nextId("PAY");
  const orderStatus = gw.paymentStatus === "pending" ? "placed" : "confirmed";
  const resolvedCustomer =
    demoCustomers.find((c) => c.id === input.customerId) ??
    demoCustomers.find((c) => c.phone === address.phone) ??
    null;
  const customerId = input.customerId ?? resolvedCustomer?.id ?? "guest";

  // Build order lines cleanly
  const orderLines: HmOrderLine[] = items.map((it, idx) => {
    const p = getProductById(it.productId)!;
    const pol = getReturnPolicy(p);
    const cleanKey = it.variantKey === "default" ? "default" : it.variantKey.replace(/\|rental$/, "");
    const stockRow = state.stock.find(
      (r) => r.warehouseId === warehouseId && r.productId === p.id && r.variantKey === cleanKey
    );
    const unitPrice = getPrice(p, cityId, isMember, pricingNow).finalPrice;
    const loc = binCodeForProduct(p.id, p.department);
    const isSoldByWeight = p.attrs.department === "food" && Boolean(p.attrs.soldByWeight);
    const isSerialTracked = p.attrs.department === "electronics" && Boolean(p.attrs.serialTracked);
    const estGrams = isSoldByWeight ? it.qty * 1000 : undefined;

    return {
      lineId: `${orderId}-L${idx + 1}`,
      productId: p.id,
      sku: skuCodeForProduct(p.id, cleanKey),
      barcode: stockRow?.barcode ?? barcodeForProduct(p.id, cleanKey),
      variantKey: it.variantKey,
      department: p.department,
      name: p.name,
      image: p.images[0]?.src ?? "",
      bin: stockRow?.bin ?? loc.bin,
      batchNo: stockRow?.batchNo,
      expiryDate: stockRow?.expiryDate,
      serialTracked: isSerialTracked,
      serialNo: isSerialTracked
        ? `SN-${orderId.replace(/[^A-Z0-9]/g, "")}-${idx + 1}`
        : undefined,
      handling: p.handling,
      returnPolicyId: pol.id,
      returnPolicyVersion: pol.version,
      qtyOrdered: it.qty,
      unitPrice,
      lineTotal: unitPrice * it.qty,
      soldByWeight: isSoldByWeight,
      estimatedWeightGrams: estGrams,
      pickedQty: 0,
      shortQty: 0,
      scannedAtPick: false,
      scannedAtPackQty: 0,
      itemStatus: "normal",
      grade: it.grade ?? "A",
      ripeness: it.ripeness ?? "ready_to_eat",
      substitution: it.substitution ?? "ask",
    };
  });

  const taxIncluded = orderLines.reduce((sum, l) => {
    const p = getProductById(l.productId);
    const rate = p?.gstRatePct ?? 0;
    return sum + Math.round((l.lineTotal * rate) / (100 + rate));
  }, 0);

  const slotObj = deliverySlots.find((s) => s.id === slot?.slotId);
  const slotDate = slot?.date ?? isoDay(nowDate);
  const slotId = slot?.slotId ?? "s-09";
  const slotLabel = slotObj?.label ?? "9 AM – 11 AM";

  const hmOrder: HmOrder = {
    id: orderId,
    ...(isSample ? { source: "sample" as const, scenarioKey: seedCtx?.scenarioKey } : { source: "real" as const }),
    customerId,
    customerName: address.name,
    customerPhone: address.phone,
    address,
    cityId,
    warehouseId,
    slot: { date: slotDate, slotId, slotLabel },
    items: orderLines,
    paymentMethod,
    paymentStatus: gw.paymentStatus === "paid" ? "successful" : gw.paymentStatus === "pending" ? "pending" : "initiated",
    paymentId,
    status: orderStatus,
    amounts: {
      itemsTotal: charges.itemsTotal,
      delivery: charges.delivery,
      coldChain: charges.coldChain,
      heavy: charges.heavy,
      cod: charges.cod,
      discount: charges.discount,
      gstIncluded: taxIncluded,
      payable: charges.total,
      finalPayable: charges.total,
    },
    createdAt: nowIso,
    updatedAt: nowIso,
    statusHistory: [
      { from: "none", to: "placed", at: nowIso, by: address.name, role: "customer" },
      ...(orderStatus === "confirmed"
        ? [
            {
              from: "placed" as const,
              to: "confirmed" as const,
              at: nowIso,
              by: paymentMethod === "cod" ? address.name : "Payment Gateway",
              role: paymentMethod === "cod" ? "customer" : "system",
              note: paymentMethod === "cod" ? "Order confirmed for Cash on Delivery" : `Paid (${gw.reference})`,
            },
          ]
        : []),
    ],
    deliveryCodeAttempts: 0,
    deliveryCodeLocked: false,
    gift,
    installationSlot,
    notes: [],
  };

  const hmPayment: HmPayment = {
    id: paymentId,
    ...(isSample ? { source: "sample" as const } : { source: "real" as const }),
    orderId,
    method: paymentMethod,
    amount: charges.total,
    status: gw.paymentStatus === "paid" ? "successful" : "pending",
    createdAt: nowIso,
    updatedAt: nowIso,
    reference: gw.reference,
  };

  // Atomically reserve stock + record movements + create order + payment + notify ops
  const movs: HmStockMovement[] = [];
  const nextStock = state.stock.map((rec) => {
    if (rec.warehouseId !== warehouseId) return rec;
    const req = neededByKey.get(`${rec.productId}:${rec.variantKey}`);
    if (!req) return rec;
    movs.push({
      id: nextId("MOV"),
      ...(isSample ? { source: "sample" as const } : { source: "real" as const }),
      sku: rec.sku,
      warehouseId: rec.warehouseId,
      qty: req.qty,
      fromState: "available",
      toState: "reserved",
      reason: "reserved",
      reference: orderId,
      by: customerId,
      at: nowIso,
    });
    return { ...rec, reserved: rec.reserved + req.qty };
  });

  const opsNotifId = nextId("NTF");
  const audId = nextId("AUD");

  useHm.setState((prev) => ({
    counters,
    orders: [hmOrder, ...prev.orders],
    payments: [hmPayment, ...prev.payments],
    stock: nextStock,
    stockMovements: [...movs, ...prev.stockMovements],
    notifications: [
      {
        id: opsNotifId,
        ...(isSample ? { source: "sample" as const } : { source: "real" as const }),
        targetRole: "operations_manager",
        type: "action",
        message: `New order ${orderId} (${paymentMethod.toUpperCase()} · ₹${charges.total}) awaiting release.`,
        link: "/portal",
        read: false,
        at: nowIso,
      },
      ...prev.notifications,
    ],
    auditLog: [
      {
        id: audId,
        ...(isSample ? { source: "sample" as const } : { source: "real" as const }),
        actor: address.name,
        role: "customer",
        action: "place_order",
        entity: "order",
        entityId: orderId,
        after: orderStatus,
        at: nowIso,
      },
      ...prev.auditLog.slice(0, 499),
    ],
  }));

  const placedOrder = toLegacyPlacedOrder(hmOrder, useHm.getState().refunds);
  useOrders.setState({ orders: useHm.getState().orders.map((o) => toLegacyPlacedOrder(o, useHm.getState().refunds)) });
  broadcastHmChange();

  return {
    ok: true,
    data: {
      hmOrder,
      placedOrder,
      paymentStatus: gw.paymentStatus,
      paymentReference: gw.reference,
    },
  };
}

export async function listOrders(filter?: { status?: string; customerId?: string }): Promise<ApiResult<HmOrder[]>> {
  return withDataSource(
    () => {
      let list = useHm.getState().orders;
      if (filter?.status) list = list.filter((o) => o.status === filter.status);
      if (filter?.customerId) list = list.filter((o) => o.customerId === filter.customerId);
      return { ok: true, data: list };
    },
    () => apiRequest<HmOrder[]>("GET", "/orders")
  );
}

export async function getOrder(orderId: string): Promise<ApiResult<HmOrder>> {
  const order = useHm.getState().orders.find((o) => o.id === orderId);
  if (!order) return { ok: false, error: { code: "NOT_FOUND", message: `Order ${orderId} not found.` } };
  return { ok: true, data: order };
}

export function getOrderReleaseChecklist(order: HmOrder) {
  return evaluateReleaseChecklist(order, useHm.getState().stock);
}

export async function releaseOrder(actor: HmActor, orderId: string, note?: string): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) return releaseOrderApi(orderId, note);
  return performAction({ actor, action: "release", entity: "order", id: orderId, reason: note }) as ApiResult<HmOrder>;
}

export async function bulkReleaseOrders(actor: HmActor, orderIds: string[]): Promise<ApiResult<{ released: string[]; failed: Array<{ id: string; message: string }> }>> {
  if (isApiDataSource()) return bulkReleaseOrdersApi(orderIds);
  const released: string[] = [];
  const failed: Array<{ id: string; message: string }> = [];
  for (const oid of orderIds) {
    const res = performAction({ actor, action: "release", entity: "order", id: oid });
    if (res.ok) released.push(oid);
    else failed.push({ id: oid, message: res.error.message });
  }
  return { ok: true, data: { released, failed } };
}

export async function holdOrder(actor: HmActor, orderId: string, reason: string): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource()) return holdOrderApi(orderId, reason);
  return performAction({ actor, action: "hold", entity: "order", id: orderId, reason }) as ApiResult<HmOrder>;
}

export async function cancelOrder(actor: HmActor, orderId: string, reason: string): Promise<ApiResult<HmOrder>> {
  if (isApiDataSource() && actor.portal === "customer") {
    const res = await cancelMyOrderApi(orderId, reason);
    if (!res.ok) return res;
    const detail = await fetchMyOrderDetailApi(orderId, actor.id);
    if (!detail.ok) return detail;
    useOrders.setState((s) => ({
      orders: [detail.data.legacy, ...s.orders.filter((o) => o.id !== detail.data.legacy.id)],
    }));
    return { ok: true, data: detail.data.hm };
  }
  if (isApiDataSource()) return cancelOrderStaffApi(orderId, reason);
  return performAction({ actor, action: "cancel", entity: "order", id: orderId, reason }) as ApiResult<HmOrder>;
}
