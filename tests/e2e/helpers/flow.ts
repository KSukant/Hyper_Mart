/**
 * Drives an order through the warehouse and delivery with the real staff API (not the UI), so a
 * test can start the screen under test at the right stage. Credentials come from backend/.env.
 */
import type { APIRequestContext } from "@playwright/test";
import { staffApi, type SeededOrder } from "./api";

type Pw = { request: { newContext: (opts?: Record<string, unknown>) => Promise<APIRequestContext> } };
type Api = Awaited<ReturnType<typeof staffApi>>;

export interface Crew {
  ops: Api;
  mgr: Api;
  picker: Api;
  packer: Api;
  qc: Api;
  partner: Api;
}

export async function crew(pw: Pw): Promise<Crew> {
  return {
    ops: await staffApi(pw, "OPS-301", "operations"),
    mgr: await staffApi(pw, "WH-401", "warehouse"),
    picker: await staffApi(pw, "WH-411", "warehouse"),
    packer: await staffApi(pw, "WH-421", "warehouse"),
    qc: await staffApi(pw, "WH-431", "warehouse"),
    partner: await staffApi(pw, "DL-501", "delivery"),
  };
}

interface Line {
  lineCode: string;
  barcode: string;
  requiredQty: number;
  pickedQty?: number;
  shortQty?: number;
}

const find = <T extends { orderCode: string }>(items: T[], orderCode: string) => {
  const hit = items.find((i) => i.orderCode === orderCode);
  if (!hit) throw new Error(`order ${orderCode} not in list`);
  return hit;
};

export async function release(c: Crew, orderCode: string) {
  return c.ops.post(`/operations/orders/${orderCode}/release`);
}

export async function pick(c: Crew, orderCode: string) {
  const list = (await c.picker.get("/fulfilment/picking/my")).items as Array<{ orderCode: string; taskCode: string; lines: Line[] }>;
  const task = find(list, orderCode);
  await c.picker.post(`/fulfilment/picking/${task.taskCode}/start`);
  for (const l of task.lines) {
    await c.picker.post(`/fulfilment/picking/${task.taskCode}/scan`, { code: l.barcode, qty: l.requiredQty });
  }
  return c.picker.post(`/fulfilment/picking/${task.taskCode}/complete`);
}

export async function assignPick(c: Crew, orderCode: string) {
  const list = (await c.mgr.get("/fulfilment/picking")).items as Array<{ orderCode: string; taskCode: string }>;
  await c.mgr.post(`/fulfilment/picking/${find(list, orderCode).taskCode}/assign`, { employeeId: "WH-411" });
}

export async function pack(c: Crew, orderCode: string) {
  const mgrList = (await c.mgr.get("/fulfilment/packing")).items as Array<{ orderCode: string; taskCode: string }>;
  const taskCode = find(mgrList, orderCode).taskCode;
  await c.mgr.post(`/fulfilment/packing/${taskCode}/assign`, { employeeId: "WH-421" });
  const mine = (await c.packer.get("/fulfilment/packing/my")).items as Array<{ orderCode: string; taskCode: string; lines: Line[] }>;
  const task = find(mine, orderCode);
  await c.packer.post(`/fulfilment/packing/${taskCode}/start`);
  const pkg = await c.packer.post(`/fulfilment/packing/${taskCode}/packages`, {
    packagingType: "Box M",
    weightKg: 1,
    items: task.lines
      .filter((l) => (l.pickedQty ?? l.requiredQty) > 0)
      .map((l) => ({ lineCode: l.lineCode, qty: l.pickedQty ?? l.requiredQty })),
  });
  await c.packer.get(`/fulfilment/packing/${taskCode}/packages/${pkg.packageCode}/label`);
  const done = await c.packer.post(`/fulfilment/packing/${taskCode}/complete`, { checklist: [{ key: "seal", ok: true }] });
  return { ...done, packageCode: pkg.packageCode as string };
}

export async function qcDecide(c: Crew, orderCode: string, decision: "pass" | "fail") {
  const list = (await c.mgr.get("/fulfilment/qc")).items as Array<{ orderCode: string; qcCode: string }>;
  const qcCode = find(list, orderCode).qcCode;
  await c.mgr.post(`/fulfilment/qc/${qcCode}/assign`, { employeeId: "WH-431" });
  return c.qc.post(`/fulfilment/qc/${qcCode}/decide`, {
    decision,
    checks: [{ checkKey: "qc-pkg-seals", passed: decision === "pass" }],
    ...(decision === "fail" ? { reason: "Seal broken at inspection" } : {}),
  });
}

export async function assignPartner(c: Crew, orderCode: string) {
  return c.ops.post(`/delivery/orders/${orderCode}/assign`, { partnerCode: "DL-501" });
}

export async function handover(c: Crew, orderCode: string, packageCodes: string[]) {
  return c.mgr.post(`/delivery/orders/${orderCode}/handover`, { scannedPackageCodes: packageCodes });
}

/** Release → … → handed over to DL-501, accepted and started. Returns the assignment code. */
export async function toOutForDelivery(c: Crew, order: SeededOrder): Promise<{ assignmentCode: string; packageCode: string }> {
  await release(c, order.orderCode);
  await assignPick(c, order.orderCode);
  await pick(c, order.orderCode);
  const packed = await pack(c, order.orderCode);
  await qcDecide(c, order.orderCode, "pass");
  const asg = await assignPartner(c, order.orderCode);
  await handover(c, order.orderCode, [packed.packageCode]);
  await c.partner.post(`/delivery/${asg.assignmentCode}/accept`);
  await c.partner.post(`/delivery/${asg.assignmentCode}/start`);
  return { assignmentCode: asg.assignmentCode as string, packageCode: packed.packageCode };
}

/** The 4-digit code, read the way the customer's own order page reads it. */
export async function deliveryCodeOf(order: SeededOrder): Promise<string> {
  const r = await order.customer.get(`/api/v1/orders/${order.orderCode}`);
  return (await r.json()).data.deliveryCode as string;
}
