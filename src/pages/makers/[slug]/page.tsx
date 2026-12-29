import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ArrowLeft, ChefHat, ShieldCheck } from "lucide-react";
import { getMakerBySlug, type HomemadeProductItem, type MakerSummary } from "@/lib/api/servicesHub";

export default function MakerDetailPage() {
  const { slug = "" } = useParams();
  const [maker, setMaker] = useState<MakerSummary | null>(null);
  const [products, setProducts] = useState<HomemadeProductItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) return;
    void getMakerBySlug(slug).then((r) => {
      if (!r.ok) {
        setError(r.error.message);
      } else {
        setMaker(r.data.maker);
        setProducts(r.data.products);
      }
    });
  }, [slug]);

  if (error) {
    return (
      <div className="mx-auto max-w-3xl p-8 text-center">
        <p className="text-base font-bold text-[#B42318]">{error}</p>
        <Link to="/food/home-made" className="mt-3 inline-block text-sm font-bold text-[#087A4A] underline">
          Back to Home-made &amp; Regional
        </Link>
      </div>
    );
  }

  if (!maker) {
    return <div className="mx-auto max-w-4xl p-8 text-sm text-[#667085]">Loading maker profile...</div>;
  }

  return (
    <div className="min-h-screen bg-[#F7FAF8] px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <Link
          to="/food/home-made"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#087A4A] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" /> Home-made &amp; Regional
        </Link>

        <div className="rounded-3xl border border-[#E1E8E3] bg-white p-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#ECFDF3] text-[#073922]">
                <ChefHat className="h-6 w-6" />
              </span>
              <div>
                <h1 className="text-2xl font-extrabold text-[#073922]">{maker.name}</h1>
                <p className="text-xs text-[#667085]">
                  {maker.city} · {maker.kitchenType.replace(/_/g, " ")}
                  {maker.foundedYear ? ` · Est. ${maker.foundedYear}` : ""}
                </p>
              </div>
            </div>
            {maker.verified && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ECFDF3] px-3 py-1 text-xs font-extrabold text-[#065F46]">
                <ShieldCheck className="h-4 w-4" /> Verified Kitchen
                {maker.fssaiNo ? ` · FSSAI ${maker.fssaiNo}` : ""}
              </span>
            )}
          </div>
          {maker.story && <p className="mt-4 text-sm leading-relaxed text-[#344054]">{maker.story}</p>}
        </div>

        <h2 className="text-lg font-extrabold text-[#073922]">Products by {maker.name}</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {products.map((p) => (
            <Link
              key={p.productCode}
              to={`/p/${p.slug}`}
              className="rounded-2xl border border-[#E1E8E3] bg-white p-5 hover:border-[#087A4A]"
            >
              <h3 className="font-extrabold text-[#073922]">{p.name}</h3>
              {p.madeOn && (
                <p className="mt-1 text-xs font-semibold text-[#B54708]">Made on {p.madeOn}</p>
              )}
              <p className="mt-3 text-lg font-extrabold text-[#073922]">
                ₹{(p.pricePaise / 100).toLocaleString("en-IN")}
              </p>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
