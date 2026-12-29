import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ChefHat, ShieldCheck } from "lucide-react";
import {
  listHomemadeFood,
  type HomemadeProductItem,
  type MakerSummary,
  type RegionalTagItem,
} from "@/lib/api/servicesHub";

export default function HomemadeFoodPage() {
  const [region, setRegion] = useState("");
  const [tags, setTags] = useState<RegionalTagItem[]>([]);
  const [makers, setMakers] = useState<MakerSummary[]>([]);
  const [items, setItems] = useState<HomemadeProductItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    void listHomemadeFood(region || undefined).then((r) => {
      if (r.ok) {
        setTags(r.data.tags);
        setMakers(r.data.makers);
        setItems(r.data.items);
      }
      setLoading(false);
    });
  }, [region]);

  return (
    <div className="min-h-screen bg-[#F7FAF8] px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-8">
        <header className="rounded-3xl bg-[#073922] p-7 text-white">
          <p className="text-xs font-bold uppercase tracking-widest text-[#A6F4C5]">
            Home-made &amp; Regional · Coimbatore
          </p>
          <h1 className="mt-1 text-3xl font-extrabold">Small-batch regional kitchens</h1>
          <p className="mt-1 text-sm text-[#D1FAE5]">
            Freshly prepared Kongu, Chettinad, and Nilgiri specialties with batch &ldquo;Made on&rdquo; dates.
          </p>
        </header>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setRegion("")}
            className={`min-h-[44px] rounded-full px-4 text-sm font-bold ${
              region === "" ? "bg-[#073922] text-white" : "border border-[#D0D5DD] bg-white text-[#344054]"
            }`}
          >
            All Regions
          </button>
          {tags.map((t) => (
            <button
              key={t.code}
              type="button"
              onClick={() => setRegion(t.code)}
              className={`min-h-[44px] rounded-full px-4 text-sm font-bold ${
                region === t.code
                  ? "bg-[#073922] text-white"
                  : "border border-[#D0D5DD] bg-white text-[#344054]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {makers.length > 0 && (
          <section className="space-y-3">
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-[#073922]">
              <ChefHat className="h-5 w-5 text-[#087A4A]" /> Verified Local Makers
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {makers.map((m) => (
                <Link
                  key={m.slug}
                  to={`/makers/${m.slug}`}
                  className="rounded-2xl border border-[#E1E8E3] bg-white p-5 hover:border-[#087A4A]"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="font-extrabold text-[#073922]">{m.name}</h3>
                    {m.verified && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#ECFDF3] px-2.5 py-0.5 text-xs font-bold text-[#065F46]">
                        <ShieldCheck className="h-3.5 w-3.5" /> Verified
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-[#667085]">
                    {m.city} · {m.kitchenType.replace(/_/g, " ")}
                    {m.fssaiNo ? ` · FSSAI ${m.fssaiNo}` : ""}
                  </p>
                  {m.story && <p className="mt-2 line-clamp-2 text-sm text-[#475467]">{m.story}</p>}
                </Link>
              ))}
            </div>
          </section>
        )}

        <section className="space-y-3">
          <h2 className="text-lg font-extrabold text-[#073922]">Regional Specialties</h2>
          {loading ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-44 animate-pulse rounded-2xl bg-[#E1E8E3]" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <p className="rounded-2xl border border-[#E1E8E3] bg-white p-8 text-center text-sm text-[#667085]">
              No items found for this regional filter yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {items.map((p) => (
                <Link
                  key={p.productCode}
                  to={`/p/${p.slug}`}
                  className="rounded-2xl border border-[#E1E8E3] bg-white p-5 hover:border-[#087A4A]"
                >
                  <div className="flex flex-wrap gap-1.5">
                    {p.regionalTag && (
                      <span className="rounded-full bg-[#ECFDF3] px-2.5 py-0.5 text-xs font-bold capitalize text-[#065F46]">
                        {p.regionalTag}
                      </span>
                    )}
                    {p.madeOn && (
                      <span className="rounded-full bg-[#FFFAEB] px-2.5 py-0.5 text-xs font-bold text-[#B54708]">
                        Made on {p.madeOn}
                      </span>
                    )}
                  </div>
                  <h3 className="mt-3 text-base font-extrabold text-[#073922]">{p.name}</h3>
                  {p.maker && (
                    <p className="mt-1 text-xs text-[#475467]">By {p.maker.name}</p>
                  )}
                  <p className="mt-3 text-lg font-extrabold text-[#073922]">
                    ₹{(p.pricePaise / 100).toLocaleString("en-IN")}
                  </p>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
