import { useState } from "react";
import type { SubstitutionPref } from "@/lib/api/orderEdits";

const OPTIONS: Array<{ id: SubstitutionPref; title: string; hint: string }> = [
  { id: "remove_refund", title: "Remove & refund", hint: "We'll refund it automatically" },
  {
    id: "best_match",
    title: "Best match",
    hint: "We'll pick the closest item at the same or lower price",
  },
  { id: "call_me", title: "Call me", hint: "Our team will call you" },
];

const LEGACY: Record<string, SubstitutionPref> = {
  cancel_item: "remove_refund",
  substitute_similar: "best_match",
  call_me: "call_me",
};

export function normalizePref(raw: string | null | undefined): SubstitutionPref {
  if (raw === "remove_refund" || raw === "best_match" || raw === "call_me") return raw;
  return (raw && LEGACY[raw]) || "remove_refund";
}

interface Props {
  value: string | null | undefined;
  items: Array<{ skuCode: string; name: string }>;
  perItem: Record<string, string> | undefined;
  onChange: (patch: Record<string, unknown>) => void;
}

/** "If something is out of stock" - 3 radio cards plus an optional per-item override. */
export function SubstitutionChooser({ value, items, perItem, onChange }: Props) {
  const current = normalizePref(value);
  const [perOpen, setPerOpen] = useState(false);
  return (
    <section className="space-y-2" aria-label="If something is out of stock">
      <h3 className="text-sm font-extrabold text-ink">If something is out of stock</h3>
      <div role="radiogroup" className="grid gap-2 sm:grid-cols-3">
        {OPTIONS.map((o) => (
          <label
            key={o.id}
            className={`flex min-h-[44px] cursor-pointer items-start gap-2 rounded-2xl border p-3 text-xs focus-within:outline focus-within:outline-2 focus-within:outline-[#085A2E] ${
              current === o.id ? "border-[#085A2E] bg-[#F0F8EC]" : "border-stone-200"
            }`}
          >
            <input
              type="radio"
              name="substitution-pref"
              checked={current === o.id}
              onChange={() => onChange({ substitutionPref: o.id })}
              className="mt-0.5"
            />
            <span>
              <strong className="block text-ink">
                {o.title}
                {o.id === "remove_refund" ? " (default)" : ""}
              </strong>
              <span className="text-muted">{o.hint}</span>
            </span>
          </label>
        ))}
      </div>
      {items.length > 1 && (
        <>
          <button
            type="button"
            onClick={() => setPerOpen((v) => !v)}
            aria-expanded={perOpen}
            className="min-h-[44px] text-xs font-bold text-[#085A2E] underline"
          >
            Set per item
          </button>
          {perOpen && (
            <ul className="space-y-2">
              {items.map((it) => (
                <li key={it.skuCode} className="flex items-center justify-between gap-2 text-xs">
                  <span className="min-w-0 truncate text-ink">{it.name}</span>
                  <select
                    aria-label={`If ${it.name} is out of stock`}
                    value={normalizePref(perItem?.[it.skuCode] ?? current)}
                    onChange={(e) =>
                      onChange({ substitutionPrefs: { [it.skuCode]: e.target.value } })
                    }
                    className="min-h-[44px] rounded-xl border border-stone-200 bg-white px-2"
                  >
                    {OPTIONS.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.title}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
