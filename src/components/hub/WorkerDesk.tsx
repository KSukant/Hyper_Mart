import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { PackageCheck, Printer, ScanLine, Scale, AlertTriangle, Plus, RotateCcw } from "lucide-react";
import { WarehouseWorkerShell } from "@/components/warehouse/WarehouseWorkerShell";
import { PACKAGING } from "@/store/hub";
import { availableOf, useHm } from "@/store/hm";
import type { HmOrder } from "@/store/hmTypes";
import { ROLES, type StaffMember } from "@/lib/staff";
import { staffActor } from "@/lib/api/types";
import {
  startPicking,
  scanPickLine,
  recordPickWeight,
  reportPickShortage,
  completePicking,
  startPacking,
  scanPackItem,
  createPackage,
  assignItemToPackage,
  togglePackageChecklist,
  printPackageLabel,
  sendBackPacking,
  completePacking,
  toggleQcChecklist,
  passQc,
  failQc,
  holdQc,
} from "@/lib/api/fulfilment";
import { requestStockAdjustment, receiveGoods } from "@/lib/api/inventory";
import { inspectReturn } from "@/lib/api/returns";
import { saveItemGradePhotoApi, uploadGradePhotoApi } from "@/lib/api/batch4";
import { uploadImageApi } from "@/lib/api/http";
import {
  listInventorySerialsApi,
  registerInventorySerialsApi,
  submitPackCustodyProofApi,
  type InventorySerialItem,
} from "@/lib/api/custody";
import { toast } from "@/components/ui/primitives";
import { GlobalScanInput } from "@/components/warehouse/GlobalScanInput";
import {
  completePackageChecklist,
  getMyPickListPdfUrl,
  getPackageChecklist,
  updatePackageChecklist,
  type PackageChecklistResponse,
} from "@/lib/api/readiness";
import {
  printPackageSealsApi,
  applyPackageSealApi,
  reprintPackageSealApi,
  type PackageSeal,
} from "@/lib/api/genuineProof";
import { packerHeatPouchApi } from "@/lib/api/heatDelivery";
import { SubstitutionOffer } from "./SubstitutionOffer";
import { cn } from "@/lib/cn";
import { useGateStaff } from "./StaffGate";
import { ActionMessage, BigButton, EmptyNote, Panel, SmallButton, StatusPill, fmtTime, useHubAction } from "./ui";

const SHELL_ROLE: Record<string, string> = {
  picker: "PICKER",
  packer: "PACKER",
  quality_checker: "QUALITY_CHECKER",
  inventory_officer: "INVENTORY_OFFICER",
};

/** /warehouse/worker: unified worker desk for signed-in role. */
export function WorkerDesk() {
  const gate = useGateStaff();
  if (!gate) return null;
  const { staff } = gate;
  const label = ROLES[staff.role].label;

  if (staff.role === "warehouse_manager") {
    return (
      <div className="grid min-h-screen place-items-center bg-[#F0F2F5] p-4">
        <Panel title="Floor staff task page" subtitle="Pickers, packers, QC and inventory officers work here.">
          <Link to="/warehouse/dashboard" className="font-bold text-[#087A4A] underline">
            Back to the manager dashboard
          </Link>
        </Panel>
      </div>
    );
  }

  return (
    <WarehouseWorkerShell role={SHELL_ROLE[staff.role]} roleTitle={`${label} · My tasks`}>
      <div className="mx-auto max-w-3xl space-y-4" data-testid={`desk-${staff.role}`}>
        <div>
          <h1 className="text-2xl font-black text-gray-900">Hi {staff.name.split(" ")[0]}</h1>
          <p className="text-sm text-gray-600">
            {label} · {staff.employeeId} · {ROLES[staff.role].description}
          </p>
        </div>
        {staff.role === "picker" && <PickerDesk me={staff} />}
        {staff.role === "packer" && <PackerDesk me={staff} />}
        {staff.role === "quality_checker" && <QcDesk me={staff} />}
        {staff.role === "inventory_officer" && <InventoryDesk me={staff} />}
      </div>
    </WarehouseWorkerShell>
  );
}

function OrderHeader({ o }: { o: HmOrder }) {
  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <div>
        <p className="font-mono text-sm font-black text-gray-900">{o.id}</p>
        <p className="text-xs text-gray-500">
          {o.customerName} · {o.items.length} lines · slot {o.slot.slotLabel} · updated {fmtTime(o.updatedAt)}
        </p>
      </div>
      <StatusPill status={o.status} />
    </div>
  );
}

type RunAsync = ReturnType<typeof useHubAction>["runAsync"];

/* ═══════════════════════════ G4: PICKER ═══════════════════════════ */

export function PickerDesk({ me, focusTaskId }: { me: StaffMember; focusTaskId?: string }) {
  const pickingTasks = useHm((s) => s.pickingTasks);
  const orders = useHm((s) => s.orders);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);
  const { msg, runAsync } = useHubAction();

  // Strictly scoped to this picker (unless self-claim enabled in settings)
  const myTasks = useMemo(
    () =>
      pickingTasks.filter((t) => {
        if (focusTaskId && t.id !== focusTaskId && t.orderId !== focusTaskId) return false;
        const owned = t.assignedTo === me.employeeId || (!t.assignedTo && selfClaim);
        return owned;
      }),
    [pickingTasks, me.employeeId, selfClaim, focusTaskId]
  );

  // Explicit URL protection if focusTaskId belongs to another picker
  const foreignFocus = useMemo(() => {
    if (!focusTaskId) return false;
    const t = pickingTasks.find((x) => x.id === focusTaskId || x.orderId === focusTaskId);
    return t && t.assignedTo && t.assignedTo !== me.employeeId && !selfClaim;
  }, [focusTaskId, pickingTasks, me.employeeId, selfClaim]);

  if (foreignFocus) {
    return (
      <Panel title="Access denied" testId="pick-list">
        <p className="text-sm font-bold text-rose-700" role="alert">Not assigned to you.</p>
      </Panel>
    );
  }

  return (
    <Panel title="My pick list" subtitle="Start picking, scan each item barcode (sorted by bin), weigh loose items (±10%), or report shortages." testId="pick-list">
      <div className="mb-3"><ActionMessage msg={msg} /></div>
      {myTasks.length === 0 ? <EmptyNote>No picking tasks assigned to you right now.</EmptyNote> : (
        <div className="space-y-4">
          {myTasks.map((task) => {
            const o = orders.find((x) => x.id === task.orderId);
            if (!o) return null;
            return <PickCard key={task.id} o={o} taskStatus={task.status} completedBy={task.completedBy} me={me} runAsync={runAsync} />;
          })}
        </div>
      )}
    </Panel>
  );
}

export function PickCard({
  o,
  taskStatus,
  completedBy,
  me,
  runAsync,
  onStart,
  onComplete,
}: {
  o: HmOrder;
  taskStatus: string;
  completedBy?: string;
  me: StaffMember;
  runAsync: RunAsync;
  onStart?: () => void;
  onComplete?: () => void;
}) {
  const actor = staffActor(me);
  const exceptions = useHm((s) => s.exceptions);
  const [barcodes, setBarcodes] = useState<Record<string, string>>({});
  const [weights, setWeights] = useState<Record<string, string>>({});
  const [shortFor, setShortFor] = useState<string | null>(null);
  const [foundQty, setFoundQty] = useState("0");
  const [shortReason, setShortReason] = useState("Not at location");

  const sortedLines = useMemo(
    () => [...o.items].sort((a, b) => a.bin.localeCompare(b.bin)),
    [o.items]
  );
  const readOnly = taskStatus === "completed" || taskStatus === "blocked";
  const hasOpenShortage = exceptions.some((e) => e.orderId === o.id && e.status === "open");
  const readyToFinish =
    taskStatus === "in_progress" &&
    !hasOpenShortage &&
    sortedLines.every((l) => l.itemStatus === "cancelled" || (l.scannedAtPick && (!l.soldByWeight || Boolean(l.actualWeightGrams))));

  return (
    <article className="rounded-xl border border-gray-200 p-3" data-testid="pick-card">
      <OrderHeader o={o} />

      {taskStatus === "in_progress" && !readOnly && (
        <div className="mb-3 space-y-2">
          <GlobalScanInput
            placeholder="Scan item barcode to pick"
            onScan={async (code) => {
              const match = sortedLines.find((l) => !l.scannedAtPick && (l.barcode === code || l.sku === code));
              if (!match) return false;
              const ok = await runAsync(() => scanPickLine(actor, o.id, match.lineId, code), `Scanned ${match.name}`);
              return ok;
            }}
          />
          <div className="flex justify-end">
            <a
              href={getMyPickListPdfUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#D0D5DD] bg-white px-3 text-xs font-semibold text-[#0B5132] hover:bg-[#F9FAFB]"
            >
              <Printer className="h-4 w-4" /> Print my list
            </a>
          </div>
        </div>
      )}
      {taskStatus === "assigned" && (
        <div className="mb-3">
          <BigButton
            className="w-full"
            onClick={() => runAsync(() => startPicking(actor, o.id), `Started picking ${o.id}.`).then((ok) => { if (ok) onStart?.(); })}
          >
            <ScanLine className="h-4 w-4" aria-hidden /> Start Picking
          </BigButton>
        </div>
      )}

      {taskStatus === "completed" && (
        <p className="mb-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
          Completed by {completedBy ?? me.name} (read-only)
        </p>
      )}
      {taskStatus === "blocked" && (
        <p className="mb-2 rounded-lg bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">
          Blocked by shortage exception — Warehouse Manager must resolve before packing.
        </p>
      )}

      <ul className="space-y-2.5">
        {sortedLines.map((l) => {
          const cancelled = l.itemStatus === "cancelled";
          return (
            <li key={l.lineId} className={cn("rounded-xl border p-2.5 text-xs", l.scannedAtPick ? "border-emerald-300 bg-emerald-50/40" : "border-gray-200 bg-gray-50")}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  {l.image && <img src={l.image} alt={l.name} className="h-10 w-10 rounded-lg object-cover border border-gray-200" />}
                  <div>
                    <p className="font-bold text-gray-900 text-sm">{l.name}</p>
                    <p className="text-gray-600">
                      Bin <strong className="font-mono text-gray-900">{l.bin}</strong> · SKU <span className="font-mono">{l.sku}</span> · Barcode <span className="font-mono font-bold text-[#087A4A]">{l.barcode}</span>
                    </p>
                    <p className="text-gray-500">
                      Req qty: <strong>{l.qtyOrdered}</strong>
                      {l.batchNo && <> · Batch {l.batchNo}</>}
                      {l.expiryDate && <> (Exp {l.expiryDate})</>}
                      {l.handling.length > 0 && <> · Handling: {l.handling.join(", ")}</>}
                      {l.soldByWeight && l.estimatedWeightGrams && <> · Est weight: {l.estimatedWeightGrams}g (±10%)</>}
                      {l.actualWeightGrams && <strong className="ml-1 text-emerald-700">· Actual: {l.actualWeightGrams}g</strong>}
                      {l.shortQty > 0 && <strong className="ml-1 text-rose-700">· Short: {l.shortQty} ({l.shortReason})</strong>}
                    </p>
                  </div>
                </div>
                {cancelled && <span className="rounded-full bg-gray-200 px-2 py-0.5 font-bold text-gray-700">Cancelled</span>}
              </div>

              {!readOnly && !cancelled && taskStatus === "in_progress" && (
                <div className="mt-2 space-y-2 border-t border-gray-200 pt-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      aria-label={`Scan barcode for ${l.name}`}
                      value={barcodes[l.lineId] ?? ""}
                      onChange={(e) => setBarcodes({ ...barcodes, [l.lineId]: e.target.value })}
                      placeholder={`Enter/scan barcode (${l.barcode})`}
                      className="h-9 flex-1 rounded-lg border border-gray-300 bg-white px-2 font-mono text-xs"
                    />
                    <SmallButton onClick={() => runAsync(() => scanPickLine(actor, o.id, l.lineId, barcodes[l.lineId] ?? l.barcode), `Scanned ${l.name}.`)}>
                      {l.scannedAtPick ? "Re-verify Scan" : "Scan Barcode"}
                    </SmallButton>
                    <SmallButton tone="plain" onClick={() => { setShortFor(shortFor === l.lineId ? null : l.lineId); setFoundQty("0"); }}>
                      Report shortage
                    </SmallButton>
                  </div>

                  {(!l.soldByWeight) && l.qtyOrdered > l.shortQty && (
                    <SubstitutionOffer
                      lineRef={l.lineId}
                      lineName={l.name}
                      maxQty={Math.max(1, l.qtyOrdered - l.shortQty)}
                    />
                  )}

                  {l.soldByWeight && (
                    <div className="flex flex-wrap items-center gap-2">
                      <Scale className="h-3.5 w-3.5 text-gray-500" />
                      <input
                        aria-label={`Actual grams for ${l.name}`}
                        type="number"
                        value={weights[l.lineId] ?? String(l.actualWeightGrams ?? l.estimatedWeightGrams ?? "")}
                        onChange={(e) => setWeights({ ...weights, [l.lineId]: e.target.value })}
                        placeholder="Actual grams"
                        className="h-9 w-36 rounded-lg border border-gray-300 bg-white px-2 font-mono text-xs"
                      />
                      <SmallButton tone="plain" onClick={() => runAsync(() => recordPickWeight(actor, o.id, l.lineId, Number(weights[l.lineId] ?? l.estimatedWeightGrams)))}>
                        Save Weight (g)
                      </SmallButton>
                    </div>
                  )}

                  {shortFor === l.lineId && (
                    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2">
                      <label className="text-xs font-bold">
                        Found qty
                        <input
                          type="number"
                          min={0}
                          max={l.qtyOrdered - 1}
                          value={foundQty}
                          onChange={(e) => setFoundQty(e.target.value)}
                          className="ml-1 h-8 w-16 rounded border border-gray-300 bg-white px-2"
                        />
                      </label>
                      <select value={shortReason} onChange={(e) => setShortReason(e.target.value)} className="h-8 rounded border border-gray-300 bg-white px-2 text-xs">
                        <option value="Not at location">Not at location</option>
                        <option value="Damaged">Damaged</option>
                        <option value="Expired">Expired</option>
                        <option value="Other">Other</option>
                      </select>
                      <SmallButton tone="danger" onClick={() => runAsync(() => reportPickShortage(actor, o.id, l.lineId, Number(foundQty), shortReason)).then((ok) => { if (ok) setShortFor(null); })}>
                        Submit Shortage Exception
                      </SmallButton>
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {!readOnly && (
        <div className="mt-3">
          <BigButton
            className="w-full"
            disabled={!readyToFinish}
            onClick={() => runAsync(() => completePicking(actor, o.id), `Picking completed for ${o.id}. Moved to Completed.`).then((ok) => { if (ok) onComplete?.(); })}
          >
            <ScanLine className="h-4 w-4" aria-hidden /> Complete Picking
          </BigButton>
        </div>
      )}
    </article>
  );
}

/* ═══════════════════════════ G5: PACKER ═══════════════════════════ */

export function PackerDesk({ me, focusTaskId }: { me: StaffMember; focusTaskId?: string }) {
  const packingTasks = useHm((s) => s.packingTasks);
  const orders = useHm((s) => s.orders);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);
  const { msg, runAsync } = useHubAction();

  const myTasks = useMemo(
    () =>
      packingTasks.filter((t) => {
        if (focusTaskId && t.id !== focusTaskId && t.orderId !== focusTaskId) return false;
        return t.assignedTo === me.employeeId || (!t.assignedTo && selfClaim);
      }),
    [packingTasks, me.employeeId, selfClaim, focusTaskId]
  );

  return (
    <Panel title="My packing queue" subtitle="Verify each picked item by barcode scan, create packages (-P1, -P2…), tick domain checklists, print labels & complete packing." testId="pack-queue">
      <div className="mb-3"><ActionMessage msg={msg} /></div>
      {myTasks.length === 0 ? <EmptyNote>No picked orders waiting for packing.</EmptyNote> : (
        <div className="space-y-4">
          {myTasks.map((t) => {
            const o = orders.find((x) => x.id === t.orderId);
            if (!o) return null;
            return <PackCard key={t.id} o={o} taskStatus={t.status} completedBy={t.completedBy} me={me} runAsync={runAsync} />;
          })}
        </div>
      )}
    </Panel>
  );
}

export function PackCard({
  o,
  taskStatus,
  completedBy,
  me,
  runAsync,
  onStart,
  onComplete,
}: {
  o: HmOrder;
  taskStatus: string;
  completedBy?: string;
  me: StaffMember;
  runAsync: RunAsync;
  onStart?: () => void;
  onComplete?: () => void;
}) {
  const actor = staffActor(me);
  const packages = useHm((s) => s.packages).filter((p) => p.orderId === o.id);
  const [scanInput, setScanInput] = useState("");
  const [pkgType, setPkgType] = useState<(typeof PACKAGING)[number]>("Box M");
  const [pkgWeight, setPkgWeight] = useState("1.0");
  const [sendBackOpen, setSendBackOpen] = useState(false);
  const [sendBackReason, setSendBackReason] = useState("Missing or damaged unit found at packing station");
  const [pkgSeals, setPkgSeals] = useState<Record<string, PackageSeal[]>>({});
  const [sealScanInput, setSealScanInput] = useState("");
  const [previewLabelPkgId, setPreviewLabelPkgId] = useState<string | null>(null);
  const [gradeByLine, setGradeByLine] = useState<Record<string, "A" | "B" | "C" | "">>({});
  const [ripenessByLine, setRipenessByLine] = useState<Record<string, string>>({});
  const [serialsByLine, setSerialsByLine] = useState<Record<string, string>>({});
  const [beforeSealKey, setBeforeSealKey] = useState<string>("");
  const [sealedBoxKey, setSealedBoxKey] = useState<string>("");
  const [proofSubmitted, setProofSubmitted] = useState(false);

  const readOnly = taskStatus === "completed" || taskStatus === "sent_back";
  const expectedLines = o.items.filter((l) => l.itemStatus !== "cancelled" && l.pickedQty > 0);
  const separatePackLines = expectedLines.filter((l) =>
    (l.handling ?? []).some((h) => h === "leak_prone" || h === "restricted_flammable")
  );
  const needsCustodyProof =
    (expectedLines.some((l) => l.department === "electronics"));
  const allScanned = expectedLines.every((l) => l.scannedAtPackQty >= l.pickedQty);
  const allAssigned = packages.length > 0 && expectedLines.every((l) => Boolean(l.packageId && packages.some((p) => p.id === l.packageId)));
  const allChecklist = packages.length > 0 && packages.every((p) => p.checklist.every((c) => c.checked));
  const allPrinted = packages.length > 0 && packages.every((p) => p.labelPrinted);
  const canComplete =
    taskStatus === "in_progress" &&
    allScanned &&
    allAssigned &&
    allChecklist &&
    allPrinted &&
    (!needsCustodyProof || proofSubmitted);

  return (
    <article className="rounded-xl border border-gray-200 p-3 space-y-3" data-testid="pack-card">
      <OrderHeader o={o} />

      {taskStatus === "assigned" || taskStatus === "unassigned" ? (
        <BigButton className="w-full" onClick={() => runAsync(() => startPacking(actor, o.id), `Started packing ${o.id}.`).then((ok) => { if (ok) onStart?.(); })}>
          Start Packing
        </BigButton>
      ) : null}

      {taskStatus === "completed" && (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
          Packed by {completedBy ?? me.name} (read-only) · {packages.length} package(s)
        </p>
      )}

      {separatePackLines.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <strong>Pack separately:</strong>{" "}
          {separatePackLines.map((l) => l.name).join(", ")} (leak-prone / flammable — use dedicated outer bag).
        </div>
      )}

      {/* 1. Scan verification */}
      <div className="space-y-2">
        <h4 className="text-xs font-black uppercase tracking-wider text-gray-500">1. Item Scan Verification</h4>
        {!readOnly && taskStatus === "in_progress" && (
          <div className="flex gap-2">
            <input
              aria-label={`Pack scan barcode for ${o.id}`}
              value={scanInput}
              onChange={(e) => setScanInput(e.target.value)}
              placeholder="Scan/type item barcode…"
              className="h-9 flex-1 rounded-lg border border-gray-300 px-2 font-mono text-xs"
            />
            <SmallButton onClick={() => runAsync(() => scanPackItem(actor, o.id, scanInput)).then((ok) => { if (ok) setScanInput(""); })}>
              Verify Scan
            </SmallButton>
          </div>
        )}
        <ul className="space-y-1.5 text-xs">
          {expectedLines.map((l) => (
            <li key={l.lineId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-gray-50 px-2.5 py-2">
              <span>
                <strong>{l.name}</strong> · <span className="font-mono text-gray-500">{l.barcode}</span>
                {l.packageId && <span className="ml-2 rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-indigo-800">{l.packageId}</span>}
              </span>
              <div className="flex items-center gap-2">
                <span className={cn("font-mono font-bold", l.scannedAtPackQty >= l.pickedQty ? "text-emerald-700" : "text-amber-700")}>
                  Scanned {l.scannedAtPackQty}/{l.pickedQty}
                </span>
                {!readOnly && taskStatus === "in_progress" && l.scannedAtPackQty < l.pickedQty && (
                  <SmallButton tone="plain" onClick={() => runAsync(() => scanPackItem(actor, o.id, l.barcode))}>
                    Scan 1
                  </SmallButton>
                )}
                {!readOnly && taskStatus === "in_progress" && l.department === "food" && (
                  <div className="flex items-center gap-1">
                    <select
                      aria-label={`Grade for ${l.name}`}
                      value={gradeByLine[l.lineId] ?? ""}
                      onChange={(e) =>
                        setGradeByLine({ ...gradeByLine, [l.lineId]: e.target.value as "A" | "B" | "C" | "" })
                      }
                      className="h-9 rounded border border-gray-300 bg-white px-2 text-xs font-bold"
                    >
                      <option value="">Select grade…</option>
                      <option value="A">Grade A</option>
                      <option value="B">Grade B</option>
                      <option value="C">Grade C</option>
                    </select>
                    <select
                      aria-label={`Ripeness for ${l.name}`}
                      value={ripenessByLine[l.lineId] ?? ""}
                      onChange={(e) =>
                        setRipenessByLine({ ...ripenessByLine, [l.lineId]: e.target.value })
                      }
                      className="h-9 rounded border border-gray-300 bg-white px-2 text-xs"
                    >
                      <option value="">Ripeness…</option>
                      <option value="raw">Raw</option>
                      <option value="ready_to_eat">Ready to eat</option>
                      <option value="very_ripe">Very ripe</option>
                    </select>
                    <label className="cursor-pointer rounded border border-emerald-600 bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100">
                      Grade photo
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          if (!f) return;
                          const selectedGrade = gradeByLine[l.lineId];
                          if (!selectedGrade) {
                            toast("Please select a grade before uploading a grade photo.");
                            return;
                          }
                          const up = await uploadGradePhotoApi(f);
                          if (!up.ok) {
                            toast(up.error.message);
                            return;
                          }
                          const res = await saveItemGradePhotoApi(o.id, l.lineId, {
                            photoKey: up.data.objectKey,
                            packedGrade: selectedGrade,
                            packedRipeness: ripenessByLine[l.lineId] || undefined,
                          });
                          toast(res.ok ? `Grade photo saved for ${l.name}.` : res.error.message);
                        }}
                      />
                    </label>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      </div>

      {/* 2. Packages & checklists */}
      {taskStatus === "in_progress" && (
        <div className="space-y-2 border-t border-gray-200 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-black uppercase tracking-wider text-gray-500">2. Packages ({packages.length})</h4>
            <div className="flex flex-wrap items-center gap-1.5">
              <select value={pkgType} onChange={(e) => setPkgType(e.target.value as (typeof PACKAGING)[number])} className="h-8 rounded-lg border border-gray-300 px-2 text-xs">
                {PACKAGING.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <input value={pkgWeight} onChange={(e) => setPkgWeight(e.target.value)} type="number" step="0.1" min="0.1" className="h-8 w-16 rounded-lg border border-gray-300 px-2 text-xs" aria-label="Package weight kg" />
              <SmallButton onClick={() => runAsync(() => createPackage(actor, o.id, pkgType, Number(pkgWeight)), "Package created.")}>
                <Plus className="h-3.5 w-3.5" /> Create Package
              </SmallButton>
            </div>
          </div>

          {packages.map((pkg, idx) => (
            <div key={pkg.id} className="space-y-2 rounded-xl border border-gray-200 bg-gray-50/70 p-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono font-black text-gray-900">{pkg.id} ({pkg.packagingType} · {pkg.weightKg} kg)</span>
                <SmallButton
                  tone={pkg.labelPrinted ? "plain" : "primary"}
                  onClick={() => {
                    setPreviewLabelPkgId(pkg.id);
                    void runAsync(() => printPackageLabel(actor, o.id, pkg.id), `Label printed for ${pkg.id}.`);
                  }}
                >
                  <Printer className="h-3.5 w-3.5" /> {pkg.labelPrinted ? "Label Printed ✓" : "Print Label"}
                </SmallButton>
              </div>

              {/* Assign items to this package */}
              <div className="flex flex-wrap gap-1.5">
                {expectedLines.map((l) => {
                  const inThis = pkg.itemLineIds.includes(l.lineId);
                  return (
                    <button
                      key={l.lineId}
                      type="button"
                      onClick={() => runAsync(() => assignItemToPackage(actor, o.id, pkg.id, l.lineId))}
                      className={cn("rounded-lg border px-2 py-1 text-[11px] font-semibold", inThis ? "border-[#087A4A] bg-[#EAF7EF] text-[#033129]" : "border-gray-300 bg-white text-gray-700")}
                    >
                      {inThis ? "✓ " : "+ "}{l.name}
                    </button>
                  );
                })}
              </div>

              {/* Domain Checklist */}
              <div className="space-y-1 pt-1">
                {pkg.checklist.map((chk) => (
                  <label key={chk.id} className="flex cursor-pointer items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      checked={chk.checked}
                      onChange={() => void runAsync(() => togglePackageChecklist(actor, o.id, pkg.id, chk.id))}
                    />
                    <span>{chk.label}</span>
                  </label>
                ))}
              </div>

              {o.items.some((x) => x.department === "beauty") && (
                <div className="space-y-2 rounded-lg border border-emerald-200 bg-white p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-emerald-900">Genuine Seals &amp; Cool Pouch (Beauty)</span>
                    <div className="flex flex-wrap gap-1.5">
                      <SmallButton
                        onClick={async () => {
                          const r = await packerHeatPouchApi(pkg.id, true);
                          if (r.ok) toast(`Cool pouch applied for ${r.data.orderCode}`);
                          else toast(r.error.message || "Could not mark cool pouch");
                        }}
                      >
                        Cool pouch ✓
                      </SmallButton>
                      <SmallButton
                        onClick={async () => {
                        const r = await printPackageSealsApi(pkg.id);
                        if (r.ok) {
                          setPkgSeals((prev) => ({ ...prev, [pkg.id]: r.data.seals }));
                          toast(`Printed ${r.data.seals.length} genuine seal(s)`);
                        } else {
                          toast(r.error.message || "Could not print seals");
                        }
                      }}
                    >
                      <Printer className="h-3 w-3" /> Print seals
                    </SmallButton>
                    </div>
                  </div>
                  {(pkgSeals[pkg.id] ?? []).length > 0 && (
                    <div className="space-y-1.5">
                      {(pkgSeals[pkg.id] ?? []).map((seal) => (
                        <div key={seal.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-gray-200 px-2 py-1 text-[11px]">
                          <span className="font-mono font-bold text-gray-900">
                            {seal.code} <span className="font-sans font-normal text-gray-500">({seal.kind})</span>
                          </span>
                          <div className="flex items-center gap-1.5">
                            {seal.status === "applied" ? (
                              <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-bold text-emerald-800">Applied ✓</span>
                            ) : seal.status === "printed" ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  const r = await applyPackageSealApi(pkg.id, seal.code);
                                  if (r.ok) {
                                    setPkgSeals((prev) => ({
                                      ...prev,
                                      [pkg.id]: (prev[pkg.id] ?? []).map((s) => (s.id === seal.id ? r.data : s)),
                                    }));
                                    toast(`Seal ${seal.code} applied`);
                                  } else {
                                    toast(r.error.message || "Apply failed");
                                  }
                                }}
                                className="rounded bg-emerald-600 px-2 py-0.5 font-bold text-white"
                              >
                                Apply seal
                              </button>
                            ) : (
                              <span className="text-gray-400">Void</span>
                            )}
                            {seal.status !== "void" && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const r = await reprintPackageSealApi(pkg.id, seal.code);
                                  if (r.ok) {
                                    setPkgSeals((prev) => ({
                                      ...prev,
                                      [pkg.id]: (prev[pkg.id] ?? []).map((s) => (s.id === seal.id ? r.data : s)),
                                    }));
                                    toast(`Reprinted seal ${r.data.code}`);
                                  } else {
                                    toast(r.error.message || "Reprint failed");
                                  }
                                }}
                                className="rounded border border-gray-300 px-1.5 py-0.5 font-semibold text-gray-700"
                              >
                                Reprint
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                      <div className="flex gap-1.5 pt-1">
                        <input
                          value={sealScanInput}
                          onChange={(e) => setSealScanInput(e.target.value)}
                          placeholder="Scan / enter seal code"
                          className="h-7 flex-1 rounded border border-gray-300 px-2 font-mono text-[11px]"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            const code = sealScanInput.trim().toUpperCase();
                            if (!code) return;
                            const r = await applyPackageSealApi(pkg.id, code);
                            if (r.ok) {
                              setPkgSeals((prev) => ({
                                ...prev,
                                [pkg.id]: (prev[pkg.id] ?? []).map((s) => (s.code === code ? r.data : s)),
                              }));
                              setSealScanInput("");
                              toast(`Seal ${code} applied`);
                            } else {
                              toast(r.error.message || "Apply failed");
                            }
                          }}
                          className="rounded bg-gray-900 px-2.5 py-1 text-[11px] font-bold text-white"
                        >
                          Scan Apply
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {previewLabelPkgId === pkg.id && (
                <div className="rounded-lg border border-dashed border-gray-400 bg-white p-2.5 text-[11px] font-mono">
                  <p className="font-bold">HYPERMART SHIPPING LABEL — {pkg.id}</p>
                  <p>Order: {o.id} · Package {idx + 1} of {packages.length}</p>
                  <p>PIN: {o.address.pincode} ({o.address.area}) · Slot: {o.slot.slotLabel}</p>
                  <p>Handling: {o.items.flatMap((x) => x.handling).filter((v, i, a) => a.indexOf(v) === i).join(", ") || "Standard"}{o.paymentMethod === "cod" ? " · [COD]" : " · [PREPAID]"}</p>
                </div>
              )}
            </div>
          ))}

          {(!readOnly && taskStatus === "in_progress") && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-2.5 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <strong className="text-[#085A2E]">Packer Damage &amp; Serial Proof</strong>
                {proofSubmitted && (
                  <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                    ✓ Proof Submitted
                  </span>
                )}
              </div>
              {expectedLines
                .filter((l) => l.department === "electronics")
                .map((l) => (
                  <div key={l.lineId} className="flex items-center gap-2">
                    <span className="w-36 truncate font-medium">{l.name}</span>
                    <input
                      value={serialsByLine[l.lineId] ?? ""}
                      onChange={(e) =>
                        setSerialsByLine({ ...serialsByLine, [l.lineId]: e.target.value })
                      }
                      placeholder="Scan serial / IMEI"
                      className="h-8 flex-1 rounded border border-gray-300 bg-white px-2 font-mono text-xs"
                    />
                    <span className="text-[11px] font-bold">
                      {serialsByLine[l.lineId]?.trim() ? "✓" : "✗"}
                    </span>
                  </div>
                ))}
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="rounded border border-dashed border-gray-300 bg-white px-2 py-1.5 text-[11px] cursor-pointer">
                  <span>Before Seal Photo {beforeSealKey ? "✓" : ""}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (!f) return;
                      const up = await uploadImageApi("pod", f);
                      if (up.ok) setBeforeSealKey(up.data.objectKey);
                      else toast(up.error.message);
                    }}
                  />
                </label>
                <label className="rounded border border-dashed border-gray-300 bg-white px-2 py-1.5 text-[11px] cursor-pointer">
                  <span>Sealed Box Photo {sealedBoxKey ? "✓" : ""}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (!f) return;
                      const up = await uploadImageApi("pod", f);
                      if (up.ok) setSealedBoxKey(up.data.objectKey);
                      else toast(up.error.message);
                    }}
                  />
                </label>
              </div>
              <SmallButton
                disabled={!beforeSealKey || !sealedBoxKey}
                onClick={() =>
                  runAsync(async () => {
                    const r = await submitPackCustodyProofApi(o.id, {
                      photoKeys: [beforeSealKey, sealedBoxKey].filter(Boolean),
                      sealCode: packages[0]?.id ?? null,
                      serialsByLine,
                    });
                    if (r.ok) setProofSubmitted(true);
                    return r;
                  }, `Packing custody proof saved for ${o.id}.`)
                }
              >
                Save Custody Proof
              </SmallButton>
              {needsCustodyProof && !proofSubmitted && (
                <p className="text-[11px] text-amber-800">
                  Submit Before Seal + Sealed Box photos to unlock Complete Packing.
                </p>
              )}
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            {packages[0]?.id && (
              <a
                href={`#checklist-${packages[0].id}`}
                onClick={(e) => {
                  e.preventDefault();
                  void getPackageChecklist(packages[0].id).then((res) => {
                    if (!res.ok) {
                      toast(res.error.message);
                      return;
                    }
                    const missing = res.data.groups.flatMap((g) => g.items.filter((i) => !i.checked).map((i) => i.key));
                    if (missing.length > 0) {
                      const allKeys = res.data.groups.flatMap((g) => g.items.map((i) => i.key));
                      void updatePackageChecklist(packages[0].id, allKeys).then((u) => {
                        if (u.ok) toast(`Checklist ticked (${u.data.checkedCount}/${u.data.totalItems})`);
                      });
                    } else {
                      void completePackageChecklist(packages[0].id).then((c) => {
                        if (c.ok) toast(`Package sealed — Put in ${c.data.bayCode}`);
                        else toast(c.error.message);
                      });
                    }
                  });
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#0B5132] px-3 text-xs font-bold text-[#0B5132] hover:bg-[#E8F5EE]"
              >
                <PackageCheck className="h-4 w-4" /> Verify &amp; Seal Checklist
              </a>
            )}
            <BigButton className="flex-1" disabled={!canComplete} onClick={() => runAsync(() => completePacking(actor, o.id), `Packing completed for ${o.id}. Sent to QC.`).then((ok) => { if (ok) onComplete?.(); })}>
              <PackageCheck className="h-4 w-4" aria-hidden /> Complete Packing
            </BigButton>
            <SmallButton tone="danger" onClick={() => setSendBackOpen(!sendBackOpen)}>
              <RotateCcw className="h-3.5 w-3.5" /> Send Back
            </SmallButton>
          </div>

          {sendBackOpen && (
            <div className="flex gap-2">
              <input value={sendBackReason} onChange={(e) => setSendBackReason(e.target.value)} className="h-9 flex-1 rounded-lg border border-gray-300 px-2 text-xs" />
              <SmallButton tone="danger" onClick={() => runAsync(() => sendBackPacking(actor, o.id, sendBackReason)).then((ok) => { if (ok) setSendBackOpen(false); })}>
                Confirm Send Back
              </SmallButton>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

/* ═══════════════════════════ G6: QUALITY CHECKER ═══════════════════════════ */

export function QcDesk({ me, focusTaskId }: { me: StaffMember; focusTaskId?: string }) {
  const qcTasks = useHm((s) => s.qcTasks);
  const orders = useHm((s) => s.orders);
  const selfClaim = useHm((s) => s.settings.allowWorkerSelfClaim);
  const { msg, runAsync } = useHubAction();

  const myTasks = useMemo(
    () =>
      qcTasks.filter((t) => {
        if (focusTaskId && t.id !== focusTaskId && t.orderId !== focusTaskId) return false;
        if (t.status === "passed") return false;
        return t.assignedTo === me.employeeId || !t.assignedTo || selfClaim;
      }),
    [qcTasks, me.employeeId, selfClaim, focusTaskId]
  );

  return (
    <>
      <Panel title="My QC Inspection Queue" subtitle="Complete domain inspection checklists. Failed/Hold orders block dispatch and return for Manager resolution." testId="qc-queue">
        <div className="mb-3"><ActionMessage msg={msg} /></div>
        {myTasks.length === 0 ? <EmptyNote>No packed orders waiting for QC inspection.</EmptyNote> : (
          <div className="space-y-4">
            {myTasks.map((t) => {
              const o = orders.find((x) => x.id === t.orderId);
              if (!o) return null;
              return <QcCard key={t.id} o={o} qc={t} me={me} runAsync={runAsync} />;
            })}
          </div>
        )}
      </Panel>
      <ReturnInspectionPanel me={me} />
    </>
  );
}

export function QcCard({
  o,
  qc,
  me,
  runAsync,
  onPass,
  onHold,
  onFail,
}: {
  o: HmOrder;
  qc: ReturnType<typeof useHm.getState>["qcTasks"][number];
  me: StaffMember;
  runAsync: RunAsync;
  onPass?: () => void;
  onHold?: () => void;
  onFail?: () => void;
}) {
  const actor = staffActor(me);
  const packages = useHm((s) => s.packages).filter((p) => p.orderId === o.id);
  const [reason, setReason] = useState(qc.reason ?? "");
  const allChecked = qc.checklist.every((c) => c.checked);

  return (
    <article className="rounded-xl border border-gray-200 p-3 space-y-2.5" data-testid="qc-card">
      <OrderHeader o={o} />
      {qc.linkedPriorQcId && (
        <p className="rounded bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-900">
          Re-inspection linked to prior QC {qc.linkedPriorQcId}
        </p>
      )}
      <p className="text-xs text-gray-600">
        Packages: <strong>{packages.map((p) => p.id).join(", ") || "1 package"}</strong> · {o.items.map((l) => `${l.name} × ${l.pickedQty}`).join(", ")}
      </p>
      <div className="space-y-1 rounded-lg bg-gray-50 p-2">
        {qc.checklist.map((chk) => (
          <label key={chk.id} className="flex cursor-pointer items-center gap-2 text-xs">
            <input type="checkbox" checked={chk.checked} onChange={() => void runAsync(() => toggleQcChecklist(actor, qc.id, chk.id))} />
            <span>{chk.label}</span>
          </label>
        ))}
      </div>
      <label className="block text-xs font-bold text-gray-700" htmlFor={`qc-${qc.id}`}>Reason (required for Fail or Hold)</label>
      <textarea id={`qc-${qc.id}`} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className="w-full rounded-xl border border-gray-300 p-2 text-sm" />
      <div className="grid grid-cols-3 gap-2">
        <BigButton disabled={!allChecked} onClick={() => runAsync(() => passQc(actor, qc.id), `QC passed for ${o.id}. Ready for dispatch.`).then((ok) => { if (ok) onPass?.(); })}>Pass</BigButton>
        <BigButton tone="warn" onClick={() => runAsync(() => holdQc(actor, qc.id, reason), `QC hold placed on ${o.id}.`).then((ok) => { if (ok) onHold?.(); })}>Hold</BigButton>
        <BigButton tone="danger" onClick={() => runAsync(() => failQc(actor, qc.id, reason), `QC failed for ${o.id}. Dispatch blocked.`).then((ok) => { if (ok) onFail?.(); })}>Fail</BigButton>
      </div>
    </article>
  );
}

export function ReturnInspectionPanel({ me }: { me: StaffMember }) {
  const actor = staffActor(me);
  const returns = useHm((s) => s.returns);
  const pendingReturns = useMemo(() => returns.filter((r) => r.status === "handed_to_warehouse"), [returns]);
  const { msg, runAsync } = useHubAction();

  return (
    <Panel title="Returned Item QC Inspection" subtitle="Returns handed back by delivery partners await inspection (restock / refurbish / damaged).">
      <div className="mb-2"><ActionMessage msg={msg} /></div>
      {pendingReturns.length === 0 ? <EmptyNote>No returned parcels waiting inspection.</EmptyNote> : (
        <ul className="space-y-2 text-xs">
          {pendingReturns.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 p-2.5">
              <span><strong className="font-mono">{r.id}</strong> · Order {r.orderId} · Reason: {r.reason} · ₹{r.amount}</span>
              <div className="flex gap-1.5">
                <SmallButton onClick={() => runAsync(() => inspectReturn(actor, r.id, "restock"), `${r.id} accepted & restocked.`)}>Accept &amp; Restock</SmallButton>
                <SmallButton tone="warn" onClick={() => runAsync(() => inspectReturn(actor, r.id, "refurbish"), `${r.id} marked refurbish.`)}>Refurbish</SmallButton>
                <SmallButton tone="danger" onClick={() => runAsync(() => inspectReturn(actor, r.id, "damaged"), `${r.id} marked damaged.`)}>Damaged</SmallButton>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/* ═══════════════════════════ G7: INVENTORY OFFICER ═══════════════════════════ */

export function InventoryReceivingAndAdjustmentsPanel({ me }: { me: StaffMember }) {
  const actor = staffActor(me);
  const stock = useHm((s) => s.stock);
  const adjustments = useHm((s) => s.stockAdjustments);
  const { msg, runAsync } = useHubAction();
  const [selectedKey, setSelectedKey] = useState("");
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");
  const [receiveQty, setReceiveQty] = useState("10");
  const [receiveBatch, setReceiveBatch] = useState("");
  const [serialInput, setSerialInput] = useState("");
  const [serials, setSerials] = useState<InventorySerialItem[]>([]);
  const cbeRows = useMemo(() => stock.filter((r) => r.warehouseId === "wh-cbe-01").slice(0, 35), [stock]);

  useEffect(() => {
    
    void listInventorySerialsApi(selectedKey || undefined).then((r) => {
      if (r.ok) setSerials(r.data.items);
    });
  }, [selectedKey]);

  return (
    <Panel title="Goods Receiving & Adjustment Request" subtitle="Receiving adds to On-hand immediately; adjustments require Warehouse Manager approval."
      right={<Link to="/warehouse/inventory" className="text-xs font-bold text-[#087A4A] underline">Full inventory</Link>}>
      <div className="mb-2"><ActionMessage msg={msg} /></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <select value={selectedKey} onChange={(e) => setSelectedKey(e.target.value)} className="h-10 rounded-xl border border-gray-300 px-3 text-xs sm:col-span-2" aria-label="Choose SKU">
          <option value="">Choose SKU…</option>
          {cbeRows.map((s) => <option key={s.sku} value={s.sku}>{s.name} (Avail: {availableOf(s)})</option>)}
        </select>
        <div className="flex gap-2">
          <input value={receiveQty} onChange={(e) => setReceiveQty(e.target.value)} type="number" min="1" className="h-10 w-20 rounded-lg border border-gray-300 px-2 text-xs" />
          <input value={receiveBatch} onChange={(e) => setReceiveBatch(e.target.value)} placeholder="Batch (optional)" className="h-10 flex-1 rounded-lg border border-gray-300 px-2 text-xs" />
          <SmallButton onClick={() => runAsync(() => receiveGoods(actor, selectedKey, "wh-cbe-01", Number(receiveQty), receiveBatch || undefined), "Goods received.")}>Receive</SmallButton>
        </div>
        <div className="flex gap-2">
          <input value={delta} onChange={(e) => setDelta(e.target.value)} placeholder="Delta (-2 or +5)" className="h-10 w-24 rounded-lg border border-gray-300 px-2 text-xs" />
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason…" className="h-10 flex-1 rounded-lg border border-gray-300 px-2 text-xs" />
          <SmallButton tone="warn" onClick={() => runAsync(() => requestStockAdjustment(actor, selectedKey, "wh-cbe-01", Number(delta), reason), "Adjustment requested.")}>Request Adj</SmallButton>
        </div>
      </div>
      {adjustments.length > 0 && (
        <ul className="mt-3 divide-y divide-gray-100 text-xs">
          {adjustments.slice(0, 8).map((a) => (
            <li key={a.id} className="flex justify-between py-1.5">
              <span><strong className="font-mono">{a.id}</strong> · {a.sku} · {a.qtyDelta > 0 ? `+${a.qtyDelta}` : a.qtyDelta} · {a.reason}</span>
              <span className="font-bold">{a.status}</span>
            </li>
          ))}
        </ul>
      )}
      {((
        <div className="mt-4 border-t border-gray-200 pt-3 space-y-2">
          <h4 className="text-xs font-black uppercase tracking-wider text-gray-500">
            Serial Number Registry ({serials.length})
          </h4>
          <div className="flex gap-2">
            <input
              value={serialInput}
              onChange={(e) => setSerialInput(e.target.value)}
              placeholder="Comma-separated serials / IMEIs for selected SKU…"
              className="h-9 flex-1 rounded-lg border border-gray-300 px-2 font-mono text-xs"
            />
            <SmallButton
              disabled={!selectedKey || !serialInput.trim()}
              onClick={() =>
                runAsync(async () => {
                  const list = serialInput
                    .split(/[,\n]+/)
                    .map((s) => s.trim())
                    .filter(Boolean);
                  const r = await registerInventorySerialsApi(selectedKey, list);
                  if (r.ok) {
                    setSerialInput("");
                    const refreshed = await listInventorySerialsApi(selectedKey);
                    if (refreshed.ok) setSerials(refreshed.data.items);
                  }
                  return r;
                }, "Serials registered.")
              }
            >
              Register Serials
            </SmallButton>
          </div>
          {serials.length > 0 && (
            <ul className="max-h-36 overflow-y-auto divide-y divide-gray-100 text-xs">
              {serials.slice(0, 20).map((sr) => (
                <li key={sr.id} className="flex justify-between py-1">
                  <span className="font-mono">{sr.serialNumber} ({sr.skuCode})</span>
                  <span className="font-semibold text-gray-600">{sr.status}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </Panel>
  );
}

export function InventoryDesk({ me }: { me: StaffMember }) {
  const stock = useHm((s) => s.stock);
  const cbeRows = useMemo(() => stock.filter((r) => r.warehouseId === "wh-cbe-01").slice(0, 35), [stock]);

  return (
    <div className="space-y-4">
      <Panel title="Live Warehouse Inventory (wh-cbe-01)" subtitle="Available = On-hand − Reserved − Picked − Packed − Damaged" testId="stock-desk"
        right={<Link to="/warehouse/inventory" className="text-xs font-bold text-[#087A4A] underline">Full inventory</Link>}>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-gray-500"><tr><th className="py-1">SKU / Product</th><th>Bin</th><th className="text-right">On hand</th><th className="text-right">Reserved</th><th className="text-right">Picked</th><th className="text-right">Packed</th><th className="text-right">Available</th></tr></thead>
            <tbody className="divide-y divide-gray-100">
              {cbeRows.map((s) => {
                const avail = availableOf(s);
                return (
                  <tr key={`${s.sku}-${s.warehouseId}`}>
                    <td className="py-1.5 pr-2"><span className="block font-semibold">{s.name}</span><span className="font-mono text-[10px] text-gray-500">{s.barcode}</span></td>
                    <td className="font-mono">{s.bin}</td>
                    <td className="text-right">{s.onHand}</td>
                    <td className="text-right text-amber-700 font-semibold">{s.reserved}</td>
                    <td className="text-right text-sky-700">{s.picked}</td>
                    <td className="text-right text-violet-700">{s.packed}</td>
                    <td className={cn("text-right font-bold", avail <= s.reorderLevel ? "text-rose-700" : "text-emerald-700")}>{avail}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <InventoryReceivingAndAdjustmentsPanel me={me} />
    </div>
  );
}
