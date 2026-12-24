import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { CheckCircle2, HelpCircle, XCircle } from "lucide-react";
import { apiRequest, isApiDataSource } from "@/lib/api/http";
import {
  askToConfirmApi,
  fetchCompatibleModelsApi,
  fetchProductFitApi,
  searchDeviceModelsApi,
  selectedDevice,
  useFit,
  type DeviceModelLite,
  type FitStatus,
} from "@/lib/api/fit";
import { useAuth } from "@/store";
import { toast } from "@/components/ui/primitives";

interface Result {
  status: FitStatus;
  note: string | null;
  device: DeviceModelLite;
}

const WORDS: Record<FitStatus, string> = {
  compatible: "Fits",
  not_compatible: "Doesn't fit",
  unknown: "Not confirmed",
};

function StatusLine({ r }: { r: Result }) {
  const tone =
    r.status === "compatible"
      ? "bg-emerald-50 text-emerald-900 border-emerald-200"
      : r.status === "not_compatible"
        ? "bg-red-50 text-red-900 border-red-200"
        : "bg-stone-100 text-stone-800 border-stone-200";
  const Icon = r.status === "compatible" ? CheckCircle2 : r.status === "not_compatible" ? XCircle : HelpCircle;
  return (
    <div className={`flex items-start gap-3 rounded-2xl border p-3 ${tone}`} aria-live="polite">
      <Icon className="mt-0.5 h-6 w-6 shrink-0" aria-hidden="true" />
      <div>
        <p className="text-base font-extrabold">
          {WORDS[r.status]} · {r.device.label}
        </p>
        {r.note && <p className="text-xs">{r.note}</p>}
        {r.status === "unknown" && <p className="text-xs">We haven't confirmed this one yet.</p>}
      </div>
    </div>
  );
}

/** The real fit card for an accessory: status for the chosen device, "check another model", ask us, model list. */
export function FitPanel({ slug }: { slug: string }) {
  const customerId = useAuth((s) => s.customerId);
  const device = useFit(selectedDevice);
  const loaded = useFit((s) => s.loaded);
  const load = useFit((s) => s.load);
  const [isAccessory, setIsAccessory] = useState<boolean | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<DeviceModelLite[]>([]);
  const [asked, setAsked] = useState(false);
  const [groups, setGroups] = useState<Array<{ brand: string; models: Array<{ id: string; label: string; note: string | null }> }>>([]);
  const [listQ, setListQ] = useState("");
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (customerId && !loaded) void load();
  }, [customerId, loaded, load]);

  useEffect(() => {
    if (!isApiDataSource()) return;
    void apiRequest<{ accessoryType?: string | null }>("GET", `/catalogue/products/${encodeURIComponent(slug)}`).then((r) =>
      setIsAccessory(r.ok ? Boolean(r.data.accessoryType) : false)
    );
  }, [slug]);

  useEffect(() => {
    setAsked(false);
    if (!isAccessory || !device) {
      setResult(null);
      return;
    }
    void fetchProductFitApi(slug, device.device.id).then((r) => setResult(r.ok ? r.data : null));
  }, [slug, isAccessory, device?.device.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isAccessory || q.trim().length < 2) {
      setHits([]);
      return;
    }
    const t = window.setTimeout(() => void searchDeviceModelsApi(q.trim()).then((r) => setHits(r.ok ? r.data : [])), 250);
    return () => window.clearTimeout(t);
  }, [q, isAccessory]);

  useEffect(() => {
    if (open && groups.length === 0) void fetchCompatibleModelsApi(slug).then((r) => r.ok && setGroups(r.data));
  }, [open, slug, groups.length]);

  const filteredGroups = useMemo(() => {
    const w = listQ.trim().toLowerCase();
    if (!w) return groups;
    return groups
      .map((g) => ({ ...g, models: g.models.filter((m) => `${g.brand} ${m.label}`.toLowerCase().includes(w)) }))
      .filter((g) => g.models.length > 0);
  }, [groups, listQ]);

  if (!isApiDataSource() || !isAccessory) return null;

  const check = async (m: DeviceModelLite) => {
    const r = await fetchProductFitApi(slug, m.id);
    if (r.ok) setResult(r.data);
    setQ("");
    setHits([]);
    setAsked(false);
  };

  return (
    <section className="space-y-3 rounded-2xl border border-line bg-white p-4" aria-label="Does it fit your device">
      <h3 className="text-sm font-extrabold text-ink">Does it fit?</h3>
      {!customerId ? (
        <p className="text-sm text-muted">Sign in and add your phone to check fit.</p>
      ) : !device && !result ? (
        <p className="text-sm text-ink">
          Add your phone to check fit.{" "}
          <Link to="/account/devices" className="font-bold text-primary underline">
            Add device
          </Link>
        </p>
      ) : result ? (
        <StatusLine r={result} />
      ) : (
        <div className="h-14 animate-pulse rounded-2xl bg-stone-100" aria-hidden="true" />
      )}

      {result?.status === "unknown" && customerId && (
        <button
          type="button"
          disabled={asked}
          className="min-h-[44px] rounded-xl border border-line px-4 text-sm font-bold text-ink disabled:opacity-70"
          onClick={async () => {
            const r = await askToConfirmApi(slug, result.device.id);
            if (r.ok) {
              setAsked(true);
              toast("We'll let you know");
            } else toast("We couldn't send that. Please try again.");
          }}
        >
          {asked ? "We'll let you know" : "Ask us to confirm"}
        </button>
      )}

      <div className="space-y-1">
        <label htmlFor="fit-other" className="text-xs font-semibold text-muted">
          Check another model
        </label>
        <input
          id="fit-other"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="e.g. Galaxy S23, iPhone 15"
          className="h-11 w-full rounded-xl border border-line px-3 text-[15px]"
        />
        {hits.length > 0 && (
          <ul className="max-h-48 overflow-auto rounded-xl border border-line bg-white">
            {hits.map((m) => (
              <li key={m.id}>
                <button type="button" className="min-h-[44px] w-full px-3 text-left text-sm hover:bg-bg" onClick={() => void check(m)}>
                  {m.brand} {m.label}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <details onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
        <summary className="min-h-[44px] cursor-pointer content-center text-sm font-bold text-ink">Fits these models</summary>
        <input
          aria-label="Search models in this list"
          value={listQ}
          onChange={(e) => setListQ(e.target.value)}
          placeholder="Search this list"
          className="mb-2 h-11 w-full rounded-xl border border-line px-3 text-sm"
        />
        {filteredGroups.length === 0 ? (
          <p className="text-xs text-muted">No confirmed models yet.</p>
        ) : (
          filteredGroups.map((g) => (
            <div key={g.brand} className="mb-2">
              <p className="text-xs font-extrabold uppercase tracking-wide text-muted">{g.brand}</p>
              <ul className="text-sm text-ink">
                {g.models.map((m) => (
                  <li key={m.id}>
                    {m.label}
                    {m.note ? <span className="text-xs text-muted"> · {m.note}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ))
        )}
      </details>
    </section>
  );
}
