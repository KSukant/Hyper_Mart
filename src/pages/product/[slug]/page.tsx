import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { fetchProductDetailApi } from "@/lib/api/catalogue";
import { isApiDataSource } from "@/lib/api/http";
import { useCatalog } from "@/lib/catalog";
import NotFound from "@/pages/not-found";
import { ProductView } from "./ProductView";

export default function Page() {
  const { slug = "" } = useParams<{ slug: string }>();
  const { getProductById } = useCatalog();
  const product = getProductById(slug);
  const [checkedApi, setCheckedApi] = useState(!isApiDataSource());

  useEffect(() => {
    if (!isApiDataSource() || !slug) return;
    let cancelled = false;
    void fetchProductDetailApi(slug).finally(() => {
      if (!cancelled) setCheckedApi(true);
    });
    return () => {
      cancelled = true;
    };
  }, [slug]);

  if (!product) return checkedApi ? <NotFound /> : null;

  return (
    <>
      <title>{`${product.name} | HyperMart`}</title>
      <meta name="description" content={product.description} />
      <ProductView slug={slug} />
    </>
  );
}
