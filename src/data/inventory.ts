import { stock, LOW_STOCK_THRESHOLD, variantKey, variantKeysFor } from "@/mocks/stock";
import { products } from "@/mocks/products";
import {
  SKU_CATALOG,
  barcodeForProduct,
  skuCodeForProduct,
} from "@/data/catalog";
import { WAREHOUSE_FACILITIES } from "@/data/locations";
import type { WarehouseBin } from "@/types/warehouse";

export { stock, LOW_STOCK_THRESHOLD, variantKey, variantKeysFor, barcodeForProduct, skuCodeForProduct };

export const ACTIVE_WAREHOUSE_ID = "wh-cbe-01";
export const ACTIVE_WAREHOUSE_IDS = new Set(
  WAREHOUSE_FACILITIES.filter((f) => f.active).map((f) => f.id)
);

type BinZone = WarehouseBin["zone"];

export function binCodeForProduct(productId: string, department: string): { bin: string; aisle: string; zone: BinZone } {
  const num = Number.parseInt(productId.replace(/\D/g, "") || "1", 10);
  if (department === "food") {
    const isCold = productId === "p-food-003" || productId === "p-food-007";
    return {
      bin: `A-0${((num - 1) % 4) + 1}-0${((num - 1) % 5) + 1}`,
      aisle: "Aisle A",
      zone: isCold ? "Cold Room (2-8°C)" : "Zone A (Ambient)",
    };
  }
  if (department === "fashion") {
    return {
      bin: `B-0${((num - 1) % 4) + 1}-0${((num - 1) % 5) + 1}`,
      aisle: "Aisle B",
      zone: "Zone B (FMCG)",
    };
  }
  if (department === "beauty") {
    return {
      bin: `B-0${((num - 1) % 3) + 1}-0${((num - 1) % 5) + 1}`,
      aisle: "Aisle B",
      zone: "Zone B (FMCG)",
    };
  }
  return {
    bin: `C-0${((num - 1) % 3) + 1}-0${((num - 1) % 5) + 1}`,
    aisle: "Aisle C",
    zone: "Zone C (Bulk)",
  };
}

export const MASTER_BIN_TEMPLATES: WarehouseBin[] = products.map((p) => {
  const loc = binCodeForProduct(p.id, p.department);
  const firstRow = stock.find((s) => s.productId === p.id && s.warehouseId === ACTIVE_WAREHOUSE_ID);
  const qty = firstRow?.available ?? 0;
  return {
    binCode: loc.bin,
    aisle: loc.aisle,
    level: ((Number.parseInt(p.id.replace(/\D/g, "") || "1", 10) - 1) % 3) + 1,
    zone: loc.zone,
    sku: skuCodeForProduct(p.id, firstRow?.variantKey ?? "default"),
    productName: p.name,
    image: p.images[0]?.src ?? "",
    currentQty: qty,
    maxCapacity: Math.max(qty * 2, 100),
    status: qty <= LOW_STOCK_THRESHOLD ? "low_stock" : "normal",
  };
});

export interface MasterStockRecord {
  sku: string;
  skuCode: string;
  productId: string;
  variantKey: string;
  warehouseId: string;
  barcode: string;
  name: string;
  department: "food" | "fashion" | "beauty" | "electronics";
  image: string;
  bin: string;
  aisle: string;
  zone: string;
  onHand: number;
  reserved: number;
  picked: number;
  packed: number;
  damaged: number;
  reorderLevel: number;
  batchNo?: string;
  mfgDate?: string;
  expiryDate?: string;
  restockDate?: string;
}

/**
 * Every SKU in SKU_CATALOG has a starting stock row in the active Coimbatore warehouse (wh-cbe-01).
 * Chennai, Bengaluru and Kochi facilities remain inactive.
 */
export function buildInitialStockLedger(): MasterStockRecord[] {
  return SKU_CATALOG.map((skuEntry) => {
    const product = products.find((p) => p.id === skuEntry.productId);
    const dept = skuEntry.department;
    const loc = binCodeForProduct(skuEntry.productId, dept);
    const row = stock.find(
      (s) =>
        s.productId === skuEntry.productId &&
        s.variantKey === skuEntry.variantKey &&
        s.warehouseId === ACTIVE_WAREHOUSE_ID
    );
    const defaultQty = dept === "electronics" ? 8 : 24;
    return {
      sku: skuEntry.skuKey,
      skuCode: skuEntry.skuCode,
      productId: skuEntry.productId,
      variantKey: skuEntry.variantKey,
      warehouseId: ACTIVE_WAREHOUSE_ID,
      barcode: skuEntry.barcode,
      name: skuEntry.skuName,
      department: dept,
      image: product?.images[0]?.src ?? skuEntry.image,
      bin: loc.bin,
      aisle: loc.aisle,
      zone: loc.zone,
      onHand: row ? row.available : defaultQty,
      reserved: 0,
      picked: 0,
      packed: 0,
      damaged: 0,
      reorderLevel: LOW_STOCK_THRESHOLD,
      batchNo: row?.batch?.batchNo,
      mfgDate: row?.batch?.mfgDate,
      expiryDate: row?.batch?.expiryDate,
      restockDate: row?.restockDate,
    };
  });
}
