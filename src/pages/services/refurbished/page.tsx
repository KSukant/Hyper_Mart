import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ArrowLeft, CheckCircle2, ShieldCheck, Smartphone } from "lucide-react";
import { listRefurbUnitsPublic, type RefurbUnitItem } from "@/lib/api/servicesHub";

export default function RefurbishedStorePage() {
  const [grade, setGrade] = useState<string>("");
  const [items, setItems] = useState<RefurbUnitItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<RefurbUnitItem | null>(null);

  useEffect(() => {
    setLoading(true);
    void listRefurbUnitsPublic(grade || undefined).then((r) => {
      if (r.ok) setItems(r.data.items);
      setLoading(false);
    });
  }, [grade]);

  return (
    <div className="min-h-screen bg-[#F7FAF8] px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <Link
              to="/services"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#087A4A] hover:underline"
            >
              <ArrowLeft className="h-4 w-4" /> Back to Services Hub
            </Link>
            <h1 className="mt-1 text-2xl font-extrabold text-[#073922]">
              Certified Refurbished Electronics
            </h1>
            <p className="text-sm text-[#475467]">
              Every unit passes a 12-point hardware check and includes a 4-month HyperMart warranty.
            </p>
          </div>
          <div className="inline-flex rounded-xl border border-[#D0D5DD] bg-white p-1">
            {[
              ["", "All Grades"],
              ["A", "Grade A"],
              ["B", "Grade B"],
              ["C", "Grade C"],
            ].map(([val, lbl]) => (
              <button
                key={lbl}
                type="button"
                onClick={() => setGrade(val)}
                className={`min-h-[44px] rounded-lg px-4 text-sm font-bold ${
                  grade === val ? "bg-[#073922] text-white" : "text-[#344054]"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-52 animate-pulse rounded-2xl bg-[#E1E8E3]" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-2xl border border-[#E1E8E3] bg-white p-10 text-center">
            <Smartphone className="mx-auto h-10 w-10 text-[#98A2B3]" />
            <p className="mt-3 text-base font-bold text-[#073922]">
              No refurbished units available in this grade right now
            </p>
            <p className="mt-1 text-sm text-[#667085]">
              Check back soon or explore phone exchange offers.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((u) => (
              <div
                key={u.unitCode}
                className="flex flex-col justify-between rounded-2xl border border-[#E1E8E3] bg-white p-5"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="rounded-full bg-[#ECFDF3] px-3 py-1 text-xs font-extrabold text-[#065F46]">
                      Grade {u.grade}
                    </span>
                    <span className="font-mono text-xs text-[#667085]">{u.unitCode}</span>
                  </div>
                  <h2 className="mt-3 text-lg font-extrabold text-[#073922]">{u.productName}</h2>
                  <p className="mt-1 text-xs text-[#475467]">
                    Serial: <span className="font-mono">{u.serialNumber}</span>
                  </p>
                  <p className="mt-3 text-2xl font-extrabold text-[#073922]">
                    ₹{(u.pricePaise / 100).toLocaleString("en-IN")}
                  </p>
                  <div className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[#087A4A]">
                    <ShieldCheck className="h-4 w-4" /> {u.warrantyMonths}-month HyperMart Refurb Warranty
                  </div>
                </div>
                <div className="mt-4 flex gap-2">
                  <button
                    type="button"
                    onClick={() => setSelected(u)}
                    className="min-h-[44px] flex-1 rounded-xl border border-[#D0D5DD] px-3 text-xs font-bold text-[#344054] hover:bg-[#F9FAFB]"
                  >
                    12-Point Report
                  </button>
                  <Link
                    to={`/p/${u.productSlug}`}
                    className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl bg-[#073922] px-3 text-xs font-bold text-white hover:bg-[#0B5132]"
                  >
                    View Product
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}

        {selected && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-extrabold text-[#073922]">
                  12-Point Inspection · {selected.unitCode}
                </h3>
                <button
                  type="button"
                  onClick={() => setSelected(null)}
                  className="min-h-[44px] rounded-xl px-3 text-sm font-bold text-[#475467]"
                >
                  Close
                </button>
              </div>
              <ul className="mt-4 space-y-2">
                {selected.inspection.map((pt) => (
                  <li
                    key={pt.key}
                    className="flex items-center justify-between rounded-xl border border-[#E1E8E3] px-3 py-2 text-sm"
                  >
                    <span>{pt.label}</span>
                    <span className="inline-flex items-center gap-1 font-bold text-[#065F46]">
                      <CheckCircle2 className="h-4 w-4" /> {pt.passed ? "Pass" : "Pending"}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
