import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Plus } from "lucide-react";
import {
  staffInspectRefurbUnit,
  staffIntakeRefurbUnit,
  staffListRefurbUnits,
  type RefurbUnitItem,
} from "@/lib/api/servicesHub";
import { toast } from "@/components/ui/primitives";

export default function StaffRefurbBenchPage() {
  const [items, setItems] = useState<RefurbUnitItem[]>([]);
  const [skuCode, setSkuCode] = useState("");
  const [serialNumber, setSerialNumber] = useState("");
  const [grade, setGrade] = useState<"A" | "B" | "C">("A");
  const [priceRupees, setPriceRupees] = useState("24999");

  const load = useCallback(async () => {
    const r = await staffListRefurbUnits();
    if (r.ok) setItems(r.data.items);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="min-h-screen bg-[#F7FAF8] p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <h1 className="text-2xl font-extrabold text-[#073922]">
          Refurbished Bench · Intake &amp; 12-Point QC
        </h1>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await staffIntakeRefurbUnit({
              skuCode,
              serialNumber,
              sourceType: "exchange",
              grade,
              pricePaise: Math.round(Number(priceRupees) * 100),
            });
            if (r.ok) {
              toast(`Intake created: ${r.data.unitCode}`);
              setSkuCode("");
              setSerialNumber("");
              void load();
            } else {
              toast(r.error.message);
            }
          }}
          className="grid grid-cols-1 gap-3 rounded-2xl border border-[#E1E8E3] bg-white p-5 sm:grid-cols-5"
        >
          <input
            required
            placeholder="SKU Code"
            value={skuCode}
            onChange={(e) => setSkuCode(e.target.value)}
            className="min-h-[44px] rounded-xl border border-[#D0D5DD] px-3 text-sm"
          />
          <input
            required
            placeholder="Serial Number"
            value={serialNumber}
            onChange={(e) => setSerialNumber(e.target.value)}
            className="min-h-[44px] rounded-xl border border-[#D0D5DD] px-3 text-sm"
          />
          <select
            value={grade}
            onChange={(e) => setGrade(e.target.value as "A" | "B" | "C")}
            className="min-h-[44px] rounded-xl border border-[#D0D5DD] px-3 text-sm"
          >
            <option value="A">Grade A</option>
            <option value="B">Grade B</option>
            <option value="C">Grade C</option>
          </select>
          <input
            required
            type="number"
            placeholder="Price (₹)"
            value={priceRupees}
            onChange={(e) => setPriceRupees(e.target.value)}
            className="min-h-[44px] rounded-xl border border-[#D0D5DD] px-3 text-sm"
          />
          <button
            type="submit"
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#073922] px-4 text-sm font-bold text-white"
          >
            <Plus className="h-4 w-4" /> Intake Unit
          </button>
        </form>

        <div className="space-y-3">
          {items.map((u) => (
            <div
              key={u.unitCode}
              className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#E1E8E3] bg-white p-5"
            >
              <div>
                <p className="text-sm font-extrabold text-[#073922]">
                  {u.unitCode} · {u.productName} (Grade {u.grade})
                </p>
                <p className="text-xs text-[#475467]">
                  Serial: {u.serialNumber} · Status: <strong>{u.status}</strong> · ₹
                  {(u.pricePaise / 100).toLocaleString("en-IN")}
                </p>
              </div>
              {u.status !== "ready" && u.status !== "sold" && (
                <button
                  type="button"
                  onClick={async () => {
                    const allPassed = u.inspection.map((c) => ({ key: c.key, passed: true }));
                    const res = await staffInspectRefurbUnit(u.unitCode, {
                      checks: allPassed,
                      grade: u.grade,
                      gradeNotes: "12-point QC verified",
                      pricePaise: u.pricePaise,
                      publish: true,
                    });
                    if (res.ok) {
                      toast(`${u.unitCode} passed 12-point check & listed!`);
                      void load();
                    } else {
                      toast(res.error.message);
                    }
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#087A4A] px-4 text-xs font-bold text-white"
                >
                  <CheckCircle2 className="h-4 w-4" /> Pass 12-Point QC &amp; Publish
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
