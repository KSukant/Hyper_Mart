import { useParams } from "react-router";
import { products } from "@/mocks";
import NotFound from "@/pages/not-found";
import { ProductView } from "./ProductView";

export default function Page() {
  const { slug = "" } = useParams<{ slug: string }>();
  const product = products.find((p) => p.slug === slug);
  if (!product) return <NotFound />;

  return (
    <>
      <title>{`${product.name} | HyperMart`}</title>
      <meta name="description" content={product.description} />
      <ProductView slug={slug} />
    </>
  );
}
