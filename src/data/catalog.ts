import {
  departments,
  categories,
  brands,
  returnPolicies,
} from "@/mocks/catalog";
import { products, productById, productBySlug } from "@/mocks/products";
import { stock } from "@/mocks/stock";
import type { AdminProduct } from "@/mocks/adminData";

export {
  departments,
  categories,
  brands,
  returnPolicies,
  products,
  productById,
  productBySlug,
};

/**
 * Derive AdminProduct catalog entries directly from the master product catalog
 * and master starting inventory (no fake sample products).
 */
export const MASTER_ADMIN_PRODUCTS: AdminProduct[] = products.map((p) => {
  const brandName = brands.find((b) => b.id === p.brandId)?.name ?? p.brandId;
  const catName = categories.find((c) => c.id === p.categoryId)?.name ?? p.categoryId;
  const prodStockRows = stock.filter((s) => s.productId === p.id);
  const totalAvailable = prodStockRows.reduce((sum, s) => sum + s.available, 0);

  return {
    id: p.id,
    name: p.name,
    sku: p.id.toUpperCase(),
    brand: brandName,
    category: `${p.department.charAt(0).toUpperCase() + p.department.slice(1)} > ${catName}`,
    domain: p.department,
    packSize: p.unit,
    price: p.price,
    compareAtPrice: p.mrp,
    stock: totalAvailable,
    offer: p.memberPrice ? `Member ₹${p.memberPrice}` : undefined,
    status: "Active",
    image: p.images[0]?.src ?? "",
    description: p.description,
    lowStockThreshold: 10,
    variants: prodStockRows
      .filter((s, idx, arr) => arr.findIndex((x) => x.variantKey === s.variantKey) === idx)
      .map((s) => ({
        sku: `${p.id.toUpperCase()}-${s.variantKey.replace(/[^A-Z0-9]/gi, "").toUpperCase() || "DEF"}`,
        color: s.variantKey.includes("|") ? s.variantKey.split("|")[1] : undefined,
        size: s.variantKey.includes("|") ? s.variantKey.split("|")[0] : p.unit,
        price: p.price,
        stock: stock
          .filter((x) => x.productId === p.id && x.variantKey === s.variantKey)
          .reduce((acc, x) => acc + x.available, 0),
      })),
    compliance: {
      meetsStandards: true,
      nonHazardous: !p.handling.includes("fragile"),
      packagingComplies: true,
    },
  };
});
