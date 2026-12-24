import { useEffect, useState } from "react";
import { Laptop, Smartphone, Star, Tablet, Watch, Headphones } from "lucide-react";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { btn, toast } from "@/components/ui/primitives";
import {
  addFitDeviceApi,
  deleteFitDeviceApi,
  patchFitDeviceApi,
  searchDeviceModelsApi,
  useFit,
  type DeviceModelLite,
  type DeviceType,
  type FitDevice,
} from "@/lib/api/fit";

const TYPES: Array<{ id: DeviceType; label: string }> = [
  { id: "phone", label: "Phone" },
  { id: "tablet", label: "Tablet" },
  { id: "laptop", label: "Laptop" },
  { id: "watch", label: "Watch" },
  { id: "earbuds", label: "Earbuds" },
];

const ICON: Record<DeviceType, typeof Smartphone> = {
  phone: Smartphone,
  tablet: Tablet,
  laptop: Laptop,
  watch: Watch,
  earbuds: Headphones,
};

function AddSheet({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [type, setType] = useState<DeviceType>("phone");
  const [brand, setBrand] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<DeviceModelLite[]>([]);
  const [picked, setPicked] = useState<DeviceModelLite | null>(null);
  const [nickname, setNickname] = useState("");
  const [primary, setPrimary] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    const t = window.setTimeout(
      () => void searchDeviceModelsApi(`${brand ?? ""} ${q}`.trim(), type).then((r) => setHits(r.ok ? r.data : [])),
      200
    );
    return () => window.clearTimeout(t);
  }, [type, brand, q]);

  const brands = [...new Set(hits.map((h) => h.brand))];
  const shown = brand ? hits.filter((h) => h.brand === brand) : hits;

  const save = async () => {
    if (!picked) return;
    setBusy(true);
    setMsg(null);
    const r = await addFitDeviceApi({ deviceModelId: picked.id, nickname: nickname.trim() || undefined, isPrimary: primary });
    setBusy(false);
    if (!r.ok) {
      setMsg(
        r.error.code === "DEVICE_LIMIT"
          ? r.error.message
          : r.error.code === "DEVICE_EXISTS"
            ? "You've already added this device."
            : "We couldn't save that. Please try again."
      );
      return;
    }
    toast("Device saved ✓");
    onAdded();
    onClose();
  };

  return (
    <BottomSheet open onClose={onClose} title="Add my device">
      <div className="space-y-4 p-4">
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Device type">
          {TYPES.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={type === t.id}
              onClick={() => {
                setType(t.id);
                setBrand(null);
                setPicked(null);
              }}
              className={`min-h-[44px] rounded-full border px-4 text-sm font-semibold ${type === t.id ? "border-[#085A2E] bg-[#085A2E] text-white" : "border-line"}`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {brands.length > 1 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Brand">
            {brands.map((b) => (
              <button
                key={b}
                type="button"
                aria-pressed={brand === b}
                onClick={() => setBrand(brand === b ? null : b)}
                className={`min-h-[44px] rounded-full border px-4 text-sm font-semibold ${brand === b ? "border-[#085A2E] bg-emerald-50" : "border-line"}`}
              >
                {b}
              </button>
            ))}
          </div>
        )}
        <input
          aria-label="Search your model"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search model, e.g. S23 or iPhone 15"
          className="h-11 w-full rounded-xl border border-line px-3 text-[15px]"
        />
        <ul className="max-h-56 overflow-auto rounded-xl border border-line" role="listbox" aria-label="Models">
          {shown.length === 0 && <li className="p-3 text-sm text-muted">No models found. Try fewer words.</li>}
          {shown.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                role="option"
                aria-selected={picked?.id === m.id}
                onClick={() => setPicked(m)}
                className={`min-h-[44px] w-full px-3 text-left text-sm ${picked?.id === m.id ? "bg-emerald-50 font-bold" : "hover:bg-bg"}`}
              >
                {m.brand} {m.label}
              </button>
            </li>
          ))}
        </ul>
        <input
          aria-label="Nickname (optional)"
          maxLength={30}
          value={nickname}
          onChange={(e) => setNickname(e.target.value)}
          placeholder="Nickname (optional)"
          className="h-11 w-full rounded-xl border border-line px-3 text-[15px]"
        />
        <label className="flex min-h-[44px] items-center gap-2 text-sm font-semibold text-ink">
          <input type="checkbox" checked={primary} onChange={(e) => setPrimary(e.target.checked)} className="h-5 w-5 accent-[#085A2E]" />
          Set as main device
        </label>
        {msg && (
          <p role="alert" className="text-sm font-semibold text-amber-900">
            {msg}
          </p>
        )}
        <button
          type="button"
          disabled={!picked || busy}
          className={`${btn("primary", "md", "w-full justify-center")} min-h-[48px]`}
          onClick={() => void save()}
        >
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </BottomSheet>
  );
}

function DeviceCard({ d, onChanged }: { d: FitDevice; onChanged: () => void }) {
  const Icon = ICON[d.device.type];
  const [editing, setEditing] = useState(false);
  const [nick, setNick] = useState(d.nickname ?? "");
  return (
    <li className="space-y-2 rounded-2xl border border-line bg-white p-4">
      <div className="flex items-center gap-3">
        <span className="grid h-11 w-11 place-items-center rounded-xl bg-bg">
          <Icon className="h-5 w-5 text-ink" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-extrabold text-ink">
            {d.device.brand} {d.device.label}
          </p>
          {d.nickname && <p className="text-xs text-muted">{d.nickname}</p>}
        </div>
        <button
          type="button"
          aria-label={d.isPrimary ? "Main device" : "Make this my main device"}
          aria-pressed={d.isPrimary}
          className="grid h-11 w-11 place-items-center rounded-full"
          onClick={async () => {
            if (d.isPrimary) return;
            const r = await patchFitDeviceApi(d.id, { isPrimary: true });
            toast(r.ok ? "Main device updated" : "We couldn't update that");
            onChanged();
          }}
        >
          <Star className={`h-5 w-5 ${d.isPrimary ? "fill-amber-400 text-amber-500" : "text-muted"}`} />
        </button>
      </div>
      {editing ? (
        <div className="flex gap-2">
          <input
            aria-label="Nickname"
            maxLength={30}
            value={nick}
            onChange={(e) => setNick(e.target.value)}
            className="h-11 flex-1 rounded-xl border border-line px-3 text-sm"
          />
          <button
            type="button"
            className={`${btn("primary", "md")} min-h-[44px]`}
            onClick={async () => {
              const r = await patchFitDeviceApi(d.id, { nickname: nick.trim() || null });
              toast(r.ok ? "Saved" : "We couldn't save that");
              setEditing(false);
              onChanged();
            }}
          >
            Save
          </button>
        </div>
      ) : (
        <div className="flex gap-4">
          <button type="button" className="min-h-[44px] text-xs font-bold text-primary underline" onClick={() => setEditing(true)}>
            Edit
          </button>
          <button
            type="button"
            className="min-h-[44px] text-xs font-bold text-red-700 underline"
            onClick={async () => {
              const r = await deleteFitDeviceApi(d.id);
              toast(r.ok ? "Removed" : "We couldn't remove that");
              onChanged();
            }}
          >
            Remove
          </button>
        </div>
      )}
    </li>
  );
}

/** "My phones & laptops": the devices that fit checks use. */
export function FitDevicesSection() {
  const { loaded, devices, load } = useFit();
  const [adding, setAdding] = useState(false);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <section aria-label="My phones and laptops" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-extrabold text-ink">My phones &amp; laptops</h2>
        <button type="button" className={`${btn("primary", "md")} min-h-[44px]`} onClick={() => setAdding(true)}>
          Add my device
        </button>
      </div>
      {!loaded ? (
        <div className="h-20 animate-pulse rounded-2xl bg-stone-100" aria-hidden="true" />
      ) : devices.length === 0 ? (
        <p className="rounded-2xl border border-line bg-white p-5 text-sm text-muted">
          Add your phone to see which covers and chargers fit.
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {devices.map((d) => (
            <DeviceCard key={d.id} d={d} onChanged={() => void load()} />
          ))}
        </ul>
      )}
      {adding && <AddSheet onClose={() => setAdding(false)} onAdded={() => void load()} />}
    </section>
  );
}
