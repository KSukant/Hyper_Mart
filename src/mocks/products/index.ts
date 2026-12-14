import type { Product } from "@/types";
import { foodProducts } from "./food";
import { fashionProducts } from "./fashion";
import { beautyProducts } from "./beauty";
import { electronicsProducts } from "./electronics";

import { PHOTOS } from "@/lib/photo-manifest";

/** Keeps only gallery images whose file exists (scripts/scan-photos.mjs lists them), so no page
 *  or modal renders a broken image. A product with none shows the "Photo coming soon" tile. */
const withExistingImages = (p: Product): Product => ({
  ...p,
  images: p.images.filter((im) => im.src.startsWith("http") || PHOTOS.has(im.src)),
});

export const products: Product[] = [...foodProducts, ...fashionProducts, ...beautyProducts, ...electronicsProducts].map(withExistingImages);
export const productById = (id: string) => products.find((p) => p.id === id);
export const productBySlug = (slug: string) => products.find((p) => p.slug === slug);
