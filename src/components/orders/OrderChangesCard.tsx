import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/api/http";

interface Change {
  at: string;
  text: string;
}

/** Plain-words timeline of edits, added items and swaps on an order. */
export function OrderChangesCard({ orderCode, refreshKey }: { orderCode: string; refreshKey?: unknown }) {
  const [items, setItems] = useState<Change[] | null>(null);
  useEffect(() => {
    void apiRequest<Change[]>("GET", `/me/orders/${encodeURIComponent(orderCode)}/changes`).then(
      (r) => setItems(r.ok ? r.data : [])
    );
  }, [orderCode, refreshKey]);
  if (!items || items.length === 0) return null;
  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-4" aria-label="Changes to your order">
      <h3 className="text-sm font-extrabold text-ink">Changes to your order</h3>
      <ol className="mt-2 space-y-2">
        {items.map((c, i) => (
          <li key={i} className="text-xs text-ink">
            <span className="mr-2 text-muted">
              {new Date(c.at).toLocaleString("en-IN", {
                day: "numeric",
                month: "short",
                hour: "numeric",
                minute: "2-digit",
                hour12: true,
                timeZone: "Asia/Kolkata",
              })}
            </span>
            {c.text}
          </li>
        ))}
      </ol>
    </section>
  );
}
