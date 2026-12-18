import { useMemo } from "react";
import { buildAdminProducts } from "@/data/catalog";
import { useHm } from "@/store/hm";
import type { AdminProduct } from "@/types/admin";
import { isApiDataSource } from "./http";
import { useAdminResource } from "./adminSync";
import { toAdminProduct } from "./adminCatalogue";

/**
 * The products the Admin pages list. Local mode: the master catalogue with local edits. Api mode: what the
 * backend holds (drafts included), with brand and category names resolved.
 */
export function useAdminProducts() {
  const api = isApiDataSource();
  const overrides = useHm((s) => s.catalogOverrides);
  const stock = useHm((s) => s.stock);
  const rows = useAdminResource("products");
  const brands = useAdminResource("brands");
  const categories = useAdminResource("categories");
  const products: AdminProduct[] = useMemo(
    () =>
      api
        ? (rows.data ?? []).map((r) => toAdminProduct(r, brands.data ?? [], categories.data ?? []))
        : buildAdminProducts(overrides, stock),
    [api, rows.data, brands.data, categories.data, overrides, stock],
  );
  return { products, resources: [rows, brands, categories] };
}
