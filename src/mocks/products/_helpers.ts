import type { ProductImage, Department } from "@/types";

/** Builds the image list for a product. Real photos go in /public/products/<slug>/<n>.jpg, next to that
 *  folder's credits.json. Images whose file doesn't exist are dropped in mocks/products/index.ts. */
export const imgs = (department: Department, slug: string, name: string, kinds: ProductImage["kind"][] = ["main", "angle", "detail"]): ProductImage[] =>
  kinds.map((kind, i) => ({
    src: `/products/${slug}/${i + 1}.jpg`,
    alt: i === 0 ? name : `${name} — ${kind.replace("_", " ")} view`,
    kind,
  }));
