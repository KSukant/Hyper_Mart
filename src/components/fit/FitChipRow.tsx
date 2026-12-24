import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ChevronDown } from "lucide-react";
import { isApiDataSource } from "@/lib/api/http";
import { selectedDevice, useFit } from "@/lib/api/fit";
import { useAuth } from "@/store";

/** Sticky "Showing fit for: Galaxy S23 ▾" row with the "Show only what fits" toggle. */
export function FitChipRow({ hiddenCount }: { hiddenCount?: number }) {
  const customerId = useAuth((s) => s.customerId);
  const { loaded, devices, onlyFits, load, select, setOnlyFits } = useFit();
  const device = useFit(selectedDevice);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (customerId && !loaded) void load();
  }, [customerId, loaded, load]);
  if (!isApiDataSource() || !customerId || !loaded) return null;

  if (devices.length === 0)
    return (
      <div className="sticky top-0 z-20 -mx-1 mb-3 flex items-center justify-between gap-2 rounded-2xl border border-line bg-white/95 px-3 py-2 text-sm backdrop-blur">
        <span className="text-ink">Add your phone to see what fits</span>
        <Link to="/account/devices" className="min-h-[44px] content-center font-bold text-primary underline">
          Add device
        </Link>
      </div>
    );

  return (
    <div className="sticky top-0 z-20 -mx-1 mb-3 space-y-1 rounded-2xl border border-line bg-white/95 px-3 py-2 backdrop-blur">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative">
          <button
            type="button"
            aria-haspopup="listbox"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-line px-3 text-sm font-semibold text-ink"
          >
            Showing fit for: <strong>{device?.device.label ?? "—"}</strong>
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          </button>
          {open && (
            <ul role="listbox" className="absolute left-0 top-12 z-30 min-w-[220px] rounded-2xl border border-line bg-white p-1 shadow-lift">
              {devices.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={d.device.id === device?.device.id}
                    onClick={() => {
                      void select(d.device.id);
                      setOpen(false);
                    }}
                    className="min-h-[44px] w-full rounded-xl px-3 text-left text-sm hover:bg-bg"
                  >
                    {d.nickname ? `${d.nickname} · ` : ""}
                    {d.device.label}
                  </button>
                </li>
              ))}
              <li>
                <Link to="/account/devices" className="block min-h-[44px] content-center rounded-xl px-3 text-sm font-bold text-primary hover:bg-bg">
                  Add another device
                </Link>
              </li>
            </ul>
          )}
        </div>
        <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm font-semibold text-ink">
          <input type="checkbox" checked={onlyFits} onChange={(e) => setOnlyFits(e.target.checked)} className="h-5 w-5 accent-[#085A2E]" />
          Show only what fits
        </label>
      </div>
      {onlyFits && (hiddenCount ?? 0) > 0 && (
        <p className="text-xs text-muted" aria-live="polite">
          Not confirmed items hidden ·{" "}
          <button type="button" className="font-bold text-primary underline" onClick={() => setOnlyFits(false)}>
            Show them
          </button>
        </p>
      )}
    </div>
  );
}
