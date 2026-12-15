import { useParams } from "react-router";
import { useCatalog } from "@/lib/catalog";
import NotFound from "@/pages/not-found";
import { ProductView } from "./ProductView";

export default function Page() {
  const { slug = "" } = useParams<{ slug: string }>();
  const { getProductById } = useCatalog();
  const product = getProductById(slug);
  if (!product) return <NotFound />;

  return (
    <>
      <title>{`${product.name} | HyperMart`}</title>
      <meta name="description" content={product.description} />
      <ProductView slug={slug} />
    </>
  );
}
