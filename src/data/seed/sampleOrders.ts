import { SKU_CATALOG, skuCodeForProduct, barcodeForProduct } from "@/data/catalog";
import { demoCustomers } from "@/data/customers";
import type { HmPackage, HmPaymentMethod } from "@/store/hmTypes";

export interface SampleScenarioItem {
  productId: string;
  variantKey: string;
  skuCode: string;
  barcode: string;
  qty: number;
  packageIndex: number; // 0 = -P1, 1 = -P2
  actualWeightGrams?: number;
  serialNumbers?: string[];
}

export interface SampleScenarioActors {
  operationsId: string;
  warehouseManagerId: string;
  pickerId: string;
  packerId: string;
  qcId: string;
  deliveryPartnerId: string;
  financeExecId?: string;
  financeManagerId?: string;
}

export interface SampleScenarioTimestamps {
  placedAt: string;
  releasedAt: string;
  assignedStaffAt: string;
  pickStartedAt: string;
  pickCompletedAt: string;
  packStartedAt: string;
  packCompletedAt: string;
  qcPassedAt: string;
  partnerAssignedAt: string;
  handoverAt: string;
  outForDeliveryAt: string;
  deliveredAt: string;
  postAction1At?: string; // COD deposit submit / weight refund review
  postAction2At?: string; // COD deposit verify / weight refund approve
  postAction3At?: string; // COD settlement approve / weight refund release
}

export interface SampleScenario {
  key: "S1" | "S2" | "S3" | "S4" | "S5";
  label: string;
  domains: Array<"food" | "fashion" | "beauty" | "electronics">;
  customerId: string;
  addressId: string;
  pincode: string;
  paymentMethod: HmPaymentMethod;
  upiId?: string;
  slotId: string;
  daysAgo: number;
  packageTypes: Array<HmPackage["packagingType"]>;
  packageWeightsKg: number[];
  items: SampleScenarioItem[];
  actors: SampleScenarioActors;
  timestamps: SampleScenarioTimestamps;
  codSettle?: boolean;
  refundWeightAdjustment?: boolean;
}

/**
 * Convert an IST business hour timestamp `daysAgo` before `baseDate` into an ISO UTC string.
 */
export function istTimestamp(baseDate: Date, daysAgo: number, istHour: number, istMinute: number): string {
  const istStr = baseDate.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }); // YYYY-MM-DD
  const [y, m, d] = istStr.split("-").map(Number);
  const utcMidnight = Date.UTC(y, m - 1, d - daysAgo, 0, 0, 0);
  // IST = UTC + 5h30m => UTC = IST - 330 min
  const targetMs = utcMidnight + (istHour * 60 + istMinute - 330) * 60_000;
  return new Date(targetMs).toISOString();
}

function makeTimestamps(baseDate: Date, daysAgo: number, startHour: number): SampleScenarioTimestamps {
  return {
    placedAt: istTimestamp(baseDate, daysAgo, startHour, 5),
    releasedAt: istTimestamp(baseDate, daysAgo, startHour, 10),
    assignedStaffAt: istTimestamp(baseDate, daysAgo, startHour, 14),
    pickStartedAt: istTimestamp(baseDate, daysAgo, startHour, 17),
    pickCompletedAt: istTimestamp(baseDate, daysAgo, startHour, 28),
    packStartedAt: istTimestamp(baseDate, daysAgo, startHour, 31),
    packCompletedAt: istTimestamp(baseDate, daysAgo, startHour, 42),
    qcPassedAt: istTimestamp(baseDate, daysAgo, startHour, 48),
    partnerAssignedAt: istTimestamp(baseDate, daysAgo, startHour, 55),
    handoverAt: istTimestamp(baseDate, daysAgo, startHour + 1, 2),
    outForDeliveryAt: istTimestamp(baseDate, daysAgo, startHour + 1, 15),
    deliveredAt: istTimestamp(baseDate, daysAgo, startHour + 1, 52),
    postAction1At: istTimestamp(baseDate, daysAgo, startHour + 2, 15),
    postAction2At: istTimestamp(baseDate, daysAgo, startHour + 2, 35),
    postAction3At: istTimestamp(baseDate, daysAgo, startHour + 2, 55),
  };
}

function itemSpec(
  productId: string,
  variantKey: string,
  qty: number,
  packageIndex = 0,
  extra?: { actualWeightGrams?: number; serialNumbers?: string[] }
): SampleScenarioItem {
  const catalogSku = SKU_CATALOG.find((s) => s.productId === productId && s.variantKey === variantKey);
  return {
    productId,
    variantKey,
    skuCode: catalogSku?.skuCode ?? skuCodeForProduct(productId, variantKey),
    barcode: catalogSku?.barcode ?? barcodeForProduct(productId, variantKey),
    qty,
    packageIndex,
    ...extra,
  };
}

const DEFAULT_ACTORS: SampleScenarioActors = {
  operationsId: "OPS-301",
  warehouseManagerId: "WH-401",
  pickerId: "WH-411",
  packerId: "WH-421",
  qcId: "WH-431",
  deliveryPartnerId: "DL-501",
  financeExecId: "FIN-202",
  financeManagerId: "FIN-201",
};

/**
 * 5 realistic Coimbatore sample DELIVERED orders (S1–S5) using master catalogue SKUs,
 * real customers, real staff actors, and relative IST timestamps across the last 7 days.
 */
export function buildSampleScenarios(baseDate = new Date()): SampleScenario[] {
  const c1 = demoCustomers.find((c) => c.id === "cu-001")!;
  const c2 = demoCustomers.find((c) => c.id === "cu-002")!;
  const c3 = demoCustomers.find((c) => c.id === "cu-003")!;
  const c4 = demoCustomers.find((c) => c.id === "cu-004")!;
  const c5 = demoCustomers.find((c) => c.id === "cu-005")!;

  return [
    {
      key: "S1",
      label: "Food & Groceries (Prepaid UPI + loose weight refund)",
      domains: ["food"],
      customerId: c1.id,
      addressId: c1.addresses[0].id,
      pincode: c1.addresses[0].pincode,
      paymentMethod: "upi",
      upiId: "priya@okaxis",
      slotId: "s-09",
      daysAgo: 6,
      packageTypes: ["Insulated cold box"],
      packageWeightsKg: [7.9],
      items: [
        // 2 kg ordered (2000g), actual 1840g (-8%, within ±10% tolerance) => weight-diff credit created
        itemSpec("p-food-001", "default", 2, 0, { actualWeightGrams: 1840 }),
        itemSpec("p-food-003", "default", 2, 0),
        itemSpec("p-food-004", "default", 1, 0),
      ],
      actors: DEFAULT_ACTORS,
      timestamps: makeTimestamps(baseDate, 6, 9),
      refundWeightAdjustment: true,
    },
    {
      key: "S2",
      label: "Fashion (Prepaid Card + size/colour variants)",
      domains: ["fashion"],
      customerId: c3.id,
      addressId: c3.addresses[0].id,
      pincode: c3.addresses[0].pincode,
      paymentMethod: "card",
      slotId: "s-12",
      daysAgo: 5,
      packageTypes: ["Paper bag"],
      packageWeightsKg: [1.1],
      items: [
        itemSpec("p-fash-001", "M|Blue", 1, 0),
        itemSpec("p-fash-003", "32|Dark Indigo", 1, 0),
      ],
      actors: DEFAULT_ACTORS,
      timestamps: makeTimestamps(baseDate, 5, 11),
    },
    {
      key: "S3",
      label: "Beauty & Personal Care (COD + verified & settled)",
      domains: ["beauty"],
      customerId: c4.id,
      addressId: c4.addresses[0].id,
      pincode: c4.addresses[0].pincode,
      paymentMethod: "cod",
      slotId: "s-17",
      daysAgo: 4,
      packageTypes: ["Box S"],
      packageWeightsKg: [0.65],
      items: [
        itemSpec("p-beau-001", "shade:Rose 04", 1, 0),
        itemSpec("p-beau-003", "default", 1, 0),
        itemSpec("p-beau-004", "default", 1, 0),
      ],
      actors: DEFAULT_ACTORS,
      timestamps: makeTimestamps(baseDate, 4, 14),
      codSettle: true,
    },
    {
      key: "S4",
      label: "Electronics (Prepaid NetBanking + serial tracking + 2 packages P1/P2)",
      domains: ["electronics"],
      customerId: c5.id,
      addressId: c5.addresses[0].id,
      pincode: c5.addresses[0].pincode,
      paymentMethod: "netbanking",
      slotId: "s-15",
      daysAgo: 3,
      packageTypes: ["Box S", "Box S"],
      packageWeightsKg: [0.35, 0.7],
      items: [
        itemSpec("p-elec-004", "default", 1, 0, { serialNumbers: ["SN-CBE-BT141-4001"] }),
        itemSpec("p-elec-007", "default", 1, 1, { serialNumbers: ["SN-CBE-M35-4002"] }),
      ],
      actors: DEFAULT_ACTORS,
      timestamps: makeTimestamps(baseDate, 3, 12),
    },
    {
      key: "S5",
      label: "Mixed 4-Domain Basket (Prepaid UPI + single attempt delivery)",
      domains: ["food", "fashion", "beauty", "electronics"],
      customerId: c2.id,
      addressId: "ad-003-cbe",
      pincode: "641035",
      paymentMethod: "upi",
      upiId: "arjun@okicici",
      slotId: "s-09",
      daysAgo: 1,
      packageTypes: ["Box M"],
      packageWeightsKg: [1.45],
      items: [
        itemSpec("p-food-008", "default", 1, 0),
        itemSpec("p-fash-007", "6–7 Y|Sunny Yellow", 1, 0),
        itemSpec("p-beau-005", "default", 1, 0),
        itemSpec("p-elec-005", "default", 1, 0),
      ],
      actors: DEFAULT_ACTORS,
      timestamps: makeTimestamps(baseDate, 1, 10),
    },
  ];
}
