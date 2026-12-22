import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { ArrowLeft } from "lucide-react";
import { isApiDataSource } from "@/lib/api/http";
import { describeApiError, useAdminResource, type AdminPincode } from "@/lib/api/adminSync";
import {
  addHolidayApi,
  removeHolidayApi,
  saveSlotApi,
  updatePincodesApi,
  updateWarehouseApi,
} from "@/lib/api/adminSettings";
import { AdminLoadState } from "@/components/admin/AdminLoadState";
import {
  adminListCourierRulesApi,
  adminUpsertCourierRuleApi,
  type CourierRuleData,
} from "@/lib/api/shipments";

const CARD = "p-6 rounded-2xl bg-white border border-[#E1E8E1] shadow-xs space-y-4 text-xs";
const INPUT = "p-2 rounded-xl bg-[#F7F7F0] border border-[#E1E8E1] text-xs font-semibold text-[#202A25] focus:outline-none focus:border-[#07563B]";
const BTN = "px-3 py-1.5 rounded-lg border border-[#E1E8E1] bg-white text-[11px] font-bold text-[#202A25] hover:bg-[#F7F7F0] disabled:opacity-50";

function Notice({ msg }: { msg: { ok: boolean; text: string } | null }) {
  if (!msg) return null;
  return (
    <p role={msg.ok ? "status" : "alert"} data-testid={msg.ok ? "location-ok" : "location-error"} className={msg.ok ? "font-semibold text-emerald-800" : "font-semibold text-rose-700"}>
      {msg.text}
    </p>
  );
}

export default function LocationsPage() {
  const api = isApiDataSource();
  const warehouses = useAdminResource("warehouses");
  const pincodes = useAdminResource("pincodes");
  const slots = useAdminResource("slots");
  const holidays = useAdminResource("holidays");
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [holiday, setHoliday] = useState({ date: "", reason: "" });
  const wh = (warehouses.data ?? [])[0];
  const [whForm, setWhForm] = useState<{ cutoff?: string; docks?: string; aisles?: string }>({});
  const [courierRules, setCourierRules] = useState<CourierRuleData[]>([]);
  const [newRuleTag, setNewRuleTag] = useState("restricted_flammable");
  const [newRuleBike, setNewRuleBike] = useState(true);
  const [newRuleVan, setNewRuleVan] = useState(true);
  const [newRuleAir, setNewRuleAir] = useState(false);
  const [newRuleSeparate, setNewRuleSeparate] = useState(true);

  useEffect(() => {
    if (!api) return;
    void adminListCourierRulesApi().then((r) => {
      if (r.ok) setCourierRules(r.data.items);
    });
  }, [api]);

  const shown = useMemo(
    () => (pincodes.data ?? []).filter((p) => !q.trim() || p.pincode.includes(q.trim()) || p.area.toLowerCase().includes(q.trim().toLowerCase())),
    [pincodes.data, q],
  );

  /** Run one write, using the shared reason box, and show what the backend said. */
  const run = async (what: string, fn: (reason: string) => Promise<{ ok: true } | { ok: false; error: { message: string; details?: unknown } }>) => {
    setMsg(null);
    if (reason.trim().length < 3) return setMsg({ ok: false, text: "Enter a reason for this change (at least 3 characters)." });
    const res = await fn(reason.trim());
    setMsg(res.ok ? { ok: true, text: `${what} saved.` } : { ok: false, text: describeApiError(res.error) });
  };

  const setPin = (p: AdminPincode, patch: { serviceable?: boolean; codEligible?: boolean }) =>
    run(`Pincode ${p.pincode}`, (r) =>
      updatePincodesApi(
        [{ pincode: p.pincode, ...patch, codBlockedReason: patch.codEligible === false ? "Blocked by Admin" : undefined }],
        r,
      ),
    );

  if (!api) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-[#202A25] tracking-tight">Locations & delivery</h1>
        <p className="text-xs text-[#6B756F]">Warehouses, pincodes, delivery slots and holidays are managed on the backend. Switch the app to api mode to edit them.</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex items-center gap-3">
        <Link to="/admin/settings" className="p-2 rounded-xl bg-white border border-[#E1E8E1] text-[#6B756F] hover:text-[#07563B]">
          <ArrowLeft className="w-4 h-4" />
        </Link>
        <div>
          <div className="text-xs font-semibold uppercase tracking-wider text-[#07563B]">System Configuration • Service Coverage</div>
          <h1 className="text-2xl font-bold text-[#202A25] tracking-tight mt-1">Locations & delivery</h1>
        </div>
      </div>

      <AdminLoadState resources={[warehouses, pincodes, slots, holidays]} what="locations" />

      <div className={CARD}>
        <label className="block max-w-md">
          <span className="font-bold text-[#202A25] block mb-1">Reason for the next change (audited)</span>
          <input aria-label="Reason for location change" value={reason} onChange={(e) => setReason(e.target.value)} className={`${INPUT} w-full`} />
        </label>
        <Notice msg={msg} />
      </div>

      <div className={CARD} data-testid="warehouses">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-[#202A25]">Warehouse settings — Coimbatore DC</h3>
            <p className="text-[11px] text-[#6B756F]">Single active fulfilment centre ({wh?.code ?? "wh-cbe-01"} · {wh?.name ?? "Coimbatore DC"})</p>
          </div>
          {wh && (
            <div className="flex items-center gap-3">
              <span className={wh.active ? "font-bold text-emerald-800" : "font-bold text-neutral-500"}>
                Status: {wh.active ? "Active" : "Paused"}
              </span>
              <button type="button" className={BTN} onClick={() => void run(`Warehouse ${wh.code}`, (r) => updateWarehouseApi(wh.code, { active: !wh.active }, r))}>
                {wh.active ? "Pause warehouse" : "Activate warehouse"}
              </button>
            </div>
          )}
        </div>
        {wh && (
          <div className="grid gap-3 sm:grid-cols-4 items-end pt-2">
            <label>
              <span className="block font-bold mb-1">Same-day cutoff (hours)</span>
              <input
                aria-label="Same-day cutoff"
                type="time"
                value={whForm.cutoff ?? wh.sameDayCutoff}
                onChange={(e) => setWhForm((f) => ({ ...f, cutoff: e.target.value }))}
                className={`${INPUT} w-full`}
              />
            </label>
            <label>
              <span className="block font-bold mb-1">Docks (capacity)</span>
              <input
                aria-label="Warehouse docks"
                type="number"
                min={1}
                value={whForm.docks ?? String(wh.docks)}
                onChange={(e) => setWhForm((f) => ({ ...f, docks: e.target.value }))}
                className={`${INPUT} w-full`}
              />
            </label>
            <label>
              <span className="block font-bold mb-1">Total aisles</span>
              <input
                aria-label="Warehouse aisles"
                type="number"
                min={1}
                value={whForm.aisles ?? String(wh.totalAisles)}
                onChange={(e) => setWhForm((f) => ({ ...f, aisles: e.target.value }))}
                className={`${INPUT} w-full`}
              />
            </label>
            <button
              type="button"
              className={BTN}
              onClick={() =>
                void run(`Warehouse ${wh.code}`, (r) =>
                  updateWarehouseApi(
                    wh.code,
                    {
                      sameDayCutoff: whForm.cutoff ?? wh.sameDayCutoff,
                      docks: Number(whForm.docks ?? wh.docks),
                      totalAisles: Number(whForm.aisles ?? wh.totalAisles),
                    },
                    r,
                  ),
                )
              }
            >
              Save warehouse settings
            </button>
          </div>
        )}
      </div>

      <div className={CARD} data-testid="pincodes">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-[#202A25]">Pincodes ({shown.length})</h3>
          <input aria-label="Search pincodes" placeholder="Search pincode or area" value={q} onChange={(e) => setQ(e.target.value)} className={INPUT} />
        </div>
        {picked.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-[#F7F7F0] p-3" data-testid="bulk-bar">
            <span className="font-bold">{picked.length} selected</span>
            <button type="button" className={BTN} onClick={() => void run("Bulk update", (r) => updatePincodesApi(picked.map((pincode) => ({ pincode, codEligible: false, codBlockedReason: "Blocked by Admin" })), r))}>Turn COD off</button>
            <button type="button" className={BTN} onClick={() => void run("Bulk update", (r) => updatePincodesApi(picked.map((pincode) => ({ pincode, codEligible: true, codBlockedReason: null })), r))}>Turn COD on</button>
            <button type="button" className={BTN} onClick={() => void run("Bulk update", (r) => updatePincodesApi(picked.map((pincode) => ({ pincode, serviceable: false })), r))}>Stop serving</button>
            <button type="button" className={BTN} onClick={() => void run("Bulk update", (r) => updatePincodesApi(picked.map((pincode) => ({ pincode, serviceable: true })), r))}>Serve</button>
          </div>
        )}
        <div className="max-h-96 overflow-auto">
          <table className="w-full text-left">
            <thead className="sticky top-0 bg-white text-[#6B756F]"><tr><th className="py-1" /><th>Pincode</th><th>Area</th><th>Band</th><th>Serviceable</th><th>COD</th></tr></thead>
            <tbody className="divide-y divide-[#E1E8E1]">
              {shown.map((p) => (
                <tr key={p.pincode} data-testid="pincode-row">
                  <td className="py-1.5"><input aria-label={`Select ${p.pincode}`} type="checkbox" checked={picked.includes(p.pincode)} onChange={(e) => setPicked((l) => (e.target.checked ? [...l, p.pincode] : l.filter((x) => x !== p.pincode)))} /></td>
                  <td className="font-mono">{p.pincode}</td>
                  <td>{p.area}</td>
                  <td>{p.distanceBand}</td>
                  <td>
                    <button type="button" aria-label={`Serviceable ${p.pincode}`} className={BTN} onClick={() => void setPin(p, { serviceable: !p.serviceable })}>{p.serviceable ? "Yes" : "No"}</button>
                  </td>
                  <td>
                    <button type="button" aria-label={`COD ${p.pincode}`} className={BTN} onClick={() => void setPin(p, { codEligible: !p.codEligible })}>{p.codEligible ? "On" : "Off"}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className={CARD} data-testid="slots">
        <h3 className="text-base font-bold text-[#202A25]">Delivery slots</h3>
        <table className="w-full text-left">
          <thead className="text-[#6B756F]"><tr><th className="py-1">Slot</th><th>Label</th><th>Same day</th><th>Capacity / warehouse</th><th>Status</th><th /></tr></thead>
          <tbody className="divide-y divide-[#E1E8E1]">
            {(slots.data ?? []).map((s) => (
              <tr key={s.slotCode}>
                <td className="py-2 font-mono">{s.slotCode}</td>
                <td>{s.label}</td>
                <td>{s.sameDayAllowed ? "Yes" : "No"}</td>
                <td>{s.capacityPerWarehouse}</td>
                <td className={s.active ? "font-bold text-emerald-800" : "font-bold text-neutral-500"}>{s.active ? "Active" : "Off"}</td>
                <td className="text-right">
                  <button
                    type="button"
                    className={BTN}
                    onClick={() =>
                      void run(`Slot ${s.slotCode}`, (r) =>
                        saveSlotApi(
                          { slotCode: s.slotCode, label: s.label, fromTime: s.from, toTime: s.to, sameDayAllowed: s.sameDayAllowed, capacityPerWarehouse: s.capacityPerWarehouse, active: !s.active, allowedHandling: s.allowedHandling },
                          false,
                          r,
                        ),
                      )
                    }
                  >
                    {s.active ? "Switch off" : "Switch on"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className={CARD} data-testid="holidays">
        <h3 className="text-base font-bold text-[#202A25]">Holidays (no deliveries)</h3>
        <div className="flex flex-wrap items-end gap-2">
          <label><span className="block font-bold mb-1">Date</span><input aria-label="Holiday date" type="date" value={holiday.date} onChange={(e) => setHoliday((h) => ({ ...h, date: e.target.value }))} className={INPUT} /></label>
          <label><span className="block font-bold mb-1">Name</span><input aria-label="Holiday name" value={holiday.reason} onChange={(e) => setHoliday((h) => ({ ...h, reason: e.target.value }))} className={INPUT} /></label>
          <button type="button" className={BTN} onClick={() => void run("Holiday", () => addHolidayApi(holiday.date, null, holiday.reason || "Holiday"))}>Add holiday</button>
        </div>
        <ul className="divide-y divide-[#E1E8E1]">
          {(holidays.data ?? []).map((h) => (
            <li key={`${h.holidayDate}-${h.warehouseCode}`} className="flex items-center justify-between py-2">
              <span><b className="font-mono">{h.holidayDate}</b> · {h.reason} · Coimbatore DC</span>
              <button type="button" className={BTN} onClick={() => void run("Holiday removed", () => removeHolidayApi(h.holidayDate, h.warehouseCode))}>Remove</button>
            </li>
          ))}
        </ul>
      </div>

      <div className={CARD} data-testid="courier-rules">
        <h3 className="text-base font-bold text-[#202A25]">Van slots &amp; courier handling rules</h3>
        <p className="text-[#6B756F]">
          Heavy / two-person items automatically route to van slots; restricted or leak-prone tags enforce separate packaging and transport rules.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <label>
            <span className="block font-bold mb-1">Handling tag</span>
            <select value={newRuleTag} onChange={(e) => setNewRuleTag(e.target.value)} className={INPUT}>
              <option value="heavy">heavy</option>
              <option value="two_person">two_person</option>
              <option value="restricted_flammable">restricted_flammable</option>
              <option value="heat_sensitive">heat_sensitive</option>
              <option value="leak_prone">leak_prone</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5 font-semibold">
            <input type="checkbox" checked={newRuleBike} onChange={(e) => setNewRuleBike(e.target.checked)} /> Bike
          </label>
          <label className="flex items-center gap-1.5 font-semibold">
            <input type="checkbox" checked={newRuleVan} onChange={(e) => setNewRuleVan(e.target.checked)} /> Van
          </label>
          <label className="flex items-center gap-1.5 font-semibold">
            <input type="checkbox" checked={newRuleAir} onChange={(e) => setNewRuleAir(e.target.checked)} /> Air
          </label>
          <label className="flex items-center gap-1.5 font-semibold">
            <input type="checkbox" checked={newRuleSeparate} onChange={(e) => setNewRuleSeparate(e.target.checked)} /> Separate bag
          </label>
          <button
            type="button"
            className={BTN}
            onClick={async () => {
              const res = await adminUpsertCourierRuleApi({
                handlingTag: newRuleTag,
                allowBike: newRuleBike,
                allowVan: newRuleVan,
                allowAir: newRuleAir,
                separateBagRequired: newRuleSeparate,
              });
              if (res.ok) {
                setMsg({ ok: true, text: `Courier rule for ${newRuleTag} saved.` });
                const refreshed = await adminListCourierRulesApi();
                if (refreshed.ok) setCourierRules(refreshed.data.items);
              } else {
                setMsg({ ok: false, text: describeApiError(res.error) });
              }
            }}
          >
            Save rule
          </button>
        </div>
        {courierRules.length > 0 && (
          <table className="w-full text-left">
            <thead className="text-[#6B756F]">
              <tr><th className="py-1">Rule</th><th>Tag</th><th>Bike</th><th>Van</th><th>Air</th><th>Separate bag</th></tr>
            </thead>
            <tbody className="divide-y divide-[#E1E8E1]">
              {courierRules.map((cr) => (
                <tr key={cr.ruleCode}>
                  <td className="py-1.5 font-mono">{cr.ruleCode}</td>
                  <td className="font-semibold">{cr.handlingTag}</td>
                  <td>{cr.allowBike ? "Yes" : "No"}</td>
                  <td>{cr.allowVan ? "Yes" : "No"}</td>
                  <td>{cr.allowAir ? "Yes" : "No"}</td>
                  <td>{cr.separateBagRequired ? "Yes" : "No"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
