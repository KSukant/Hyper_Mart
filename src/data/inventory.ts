import { stock, LOW_STOCK_THRESHOLD, variantKey, variantKeysFor } from "@/mocks/stock";
import { products } from "@/mocks/products";
import { warehouses } from "@/mocks/geo";
import type { WarehouseBin } from "@/types/warehouse";

export { stock, LOW_STOCK_THRESHOLD, variantKey, variantKeysFor };

export function barcodeForProduct(productId: string, variant = "default"): string {
  const cleanId = productId.replace(/[^a-z0-9]/gi, "").toUpperCase();
  const cleanVar = variant === "default" ? "" : `-${variant.replace(/[^a-z0-9]/gi, "").toUpperCase()}`;
  return `HM-${cleanId}${cleanVar}`;
}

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
  const firstRow = stock.find((s) => s.productId === p.id && s.warehouseId === warehouses[0].id);
  const qty = firstRow?.available ?? 0;
  return {
    binCode: loc.bin,
    aisle: loc.aisle,
    level: ((Number.parseInt(p.id.replace(/\D/g, "") || "1", 10) - 1) % 3) + 1,
    zone: loc.zone,
    sku: p.id.toUpperCase(),
    productName: p.name,
    image: p.images[0]?.src ?? "",
    currentQty: qty,
    maxCapacity: Math.max(qty * 2, 100),
    status: qty <= LOW_STOCK_THRESHOLD ? "low_stock" : "normal",
  };
});

export interface MasterStockRecord {
  sku: string;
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

export function buildInitialStockLedger(): MasterStockRecord[] {
  return stock.map((row) => {
    const product = products.find((p) => p.id === row.productId);
    const dept = product?.department ?? "food";
    const loc = binCodeForProduct(row.productId, dept);
    return {
      sku: `${row.productId}:${row.variantKey}`,
      productId: row.productId,
      variantKey: row.variantKey,
      warehouseId: row.warehouseId,
      barcode: barcodeForProduct(row.productId, row.variantKey),
      name: product ? (row.variantKey === "default" ? product.name : `${product.name} (${row.variantKey})`) : row.productId,
      department: dept,
      image: product?.images[0]?.src ?? "",
      bin: loc.bin,
      aisle: loc.aisle,
      zone: loc.zone,
      onHand: row.available,
      reserved: 0,
      picked: 0,
      packed: 0,
      damaged: 0,
      reorderLevel: LOW_STOCK_THRESHOLD,
      batchNo: row.batch?.batchNo,
      mfgDate: row.batch?.mfgDate,
      expiryDate: row.batch?.expiryDate,
      restockDate: row.restockDate,
    };
  });
}
