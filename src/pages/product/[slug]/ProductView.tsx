import { Suspense } from "react";
import { getProduct } from "@/lib/catalog";
import { ProductPageShell } from "@/components/pdp/ProductPageShell";
import NotFound from "@/pages/not-found";

export function ProductView({ slug }: { slug: string }) {
  const product = getProduct(slug);
  if (!product) {
    return <NotFound />;
  }

  return (
    <Suspense fallback={<div className="min-h-screen bg-bg animate-pulse" />}>
      <ProductPageShell product={product} />
    </Suspense>
  );
}
