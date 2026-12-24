import { useState } from "react";
import { useSearchParams } from "react-router";
import { CompatibilityGrid } from "@/components/admin/fit/CompatibilityGrid";

export default function AdminCompatibilityPage() {
  const [sp] = useSearchParams();
  const [code, setCode] = useState(sp.get("product") ?? "");
  const [active, setActive] = useState(sp.get("product") ?? "");
  return (
    <div className="space-y-4" data-testid="admin-compatibility">
      <header>
        <h1 className="text-2xl font-black text-gray-900">Accessory compatibility</h1>
        <p className="text-xs text-gray-500">Open a product by its code or slug, then set which models it fits.</p>
      </header>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setActive(code.trim());
        }}
      >
        <input
          aria-label="Product code or slug"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="p-elec-005"
          className="h-11 w-64 rounded-xl border border-gray-300 px-3"
        />
        <button type="submit" className="min-h-[44px] rounded-xl bg-[#085A2E] px-5 text-sm font-bold text-white">
          Open
        </button>
      </form>
      {active && <CompatibilityGrid key={active} productCode={active} focusDevice={sp.get("device") ?? undefined} />}
    </div>
  );
}
