import { buildSampleScenarios, type SampleScenario } from "@/data/seed/sampleOrders";
import { demoCustomers } from "@/data/customers";
import { findStaff } from "@/lib/staff";
import { recordAdminSeedAudit, runWithSeedAt } from "@/lib/orderFlow";
import { useHm, toLegacyPlacedOrder } from "@/store/hm";
import { useOrders } from "@/store";
import type { HmActor } from "@/store/hmTypes";
import { placeOrder, releaseOrder } from "@/lib/api/orders";
import {
  assignItemToPackage,
  assignWarehouseStaff,
  completePacking,
  completePicking,
  confirmHandover,
  createPackage,
  passQc,
  printPackageLabel,
  recordPickWeight,
  scanPackItem,
  scanPickLine,
  startPacking,
  startPicking,
  togglePackageChecklist,
  toggleQcChecklist,
} from "@/lib/api/fulfilment";
import {
  acceptDeliveryAssignment,
  assignDeliveryPartner,
  startDelivery,
  verifyDeliveryCodeAndDeliver,
} from "@/lib/api/delivery";
import { approveCodSettlement, submitCodDeposit, verifyCodDeposit } from "@/lib/api/cod";
import { approveRefund, releaseRefund, reviewRefund } from "@/lib/api/refunds";
import type { ApiResult } from "@/lib/api/types";

function actorOf(employeeId: string): HmActor {
  const s = findStaff(employeeId);
  if (!s) {
    throw new Error(`Staff member ${employeeId} not found in src/data/staff.ts`);
  }
  return { id: s.employeeId, name: s.name, role: s.role };
}

function assertOk<T>(res: ApiResult<T>, stepLabel: string): T {
  if (!res.ok) {
    throw new Error(`${stepLabel}: ${res.error.message} (${res.error.code})`);
  }
  return res.data;
}

async function replayOneScenario(sc: SampleScenario): Promise<string> {
  const customer = demoCustomers.find((c) => c.id === sc.customerId);
  if (!customer) throw new Error(`Customer ${sc.customerId} not found.`);
  const address = customer.addresses.find((a) => a.id === sc.addressId) ?? customer.addresses[0];

  const ops = actorOf(sc.actors.operationsId);
  const whMgr = actorOf(sc.actors.warehouseManagerId);
  const picker = actorOf(sc.actors.pickerId);
  const packer = actorOf(sc.actors.packerId);
  const qc = actorOf(sc.actors.qcId);
  const partner = actorOf(sc.actors.deliveryPartnerId);

  const ts = sc.timestamps;
  const slotDate = ts.deliveredAt.slice(0, 10);

  // 1. Place order (checkout + gateway / COD confirm)
  const placed = await runWithSeedAt(ts.placedAt, sc.key, () =>
    placeOrder({
      customerId: customer.id,
      items: sc.items.map((it) => ({
        productId: it.productId,
        variantKey: it.variantKey,
        qty: it.qty,
      })),
      pincode: sc.pincode,
      cityId: "cbe",
      isMember: customer.isMember,
      paymentMethod: sc.paymentMethod === "bank_transfer" ? "upi" : sc.paymentMethod,
      upiId: sc.upiId,
      address,
      slot: { date: slotDate, slotId: sc.slotId },
    })
  );
  const orderId = assertOk(placed, `${sc.key} placeOrder`).hmOrder.id;

  // 2. Operations release
  assertOk(
    await runWithSeedAt(ts.releasedAt, sc.key, () => releaseOrder(ops, orderId, `Sample ${sc.key} released`)),
    `${sc.key} releaseOrder`
  );

  // 3. Warehouse Manager assigns picker, packer, QC
  assertOk(
    await runWithSeedAt(ts.assignedStaffAt, sc.key, () =>
      assignWarehouseStaff(whMgr, orderId, {
        pickerId: picker.id,
        packerId: packer.id,
        qcId: qc.id,
      })
    ),
    `${sc.key} assignWarehouseStaff`
  );

  // 4. Picker starts, scans barcodes (+ actual weight / serials), completes
  assertOk(
    await runWithSeedAt(ts.pickStartedAt, sc.key, () => startPicking(picker, orderId)),
    `${sc.key} startPicking`
  );
  const orderAfterPickStart = useHm.getState().orders.find((o) => o.id === orderId)!;
  for (let i = 0; i < orderAfterPickStart.items.length; i++) {
    const line = orderAfterPickStart.items[i];
    const specItem = sc.items[i];
    assertOk(
      await runWithSeedAt(ts.pickStartedAt, sc.key, () =>
        scanPickLine(
          picker,
          orderId,
          line.lineId,
          line.barcode,
          line.qtyOrdered,
          specItem?.serialNumbers?.[0]
        )
      ),
      `${sc.key} scanPickLine(${line.name})`
    );
    if (line.soldByWeight && specItem?.actualWeightGrams) {
      assertOk(
        await runWithSeedAt(ts.pickCompletedAt, sc.key, () =>
          recordPickWeight(picker, orderId, line.lineId, specItem.actualWeightGrams!)
        ),
        `${sc.key} recordPickWeight(${line.name})`
      );
    }
  }
  assertOk(
    await runWithSeedAt(ts.pickCompletedAt, sc.key, () => completePicking(picker, orderId)),
    `${sc.key} completePicking`
  );

  // 5. Packer starts, scans items, creates P1..Pk, assigns items, checks checklists, prints labels, completes
  assertOk(
    await runWithSeedAt(ts.packStartedAt, sc.key, () => startPacking(packer, orderId)),
    `${sc.key} startPacking`
  );
  const orderAtPack = useHm.getState().orders.find((o) => o.id === orderId)!;
  for (const line of orderAtPack.items) {
    for (let u = 0; u < line.pickedQty; u++) {
      assertOk(
        await runWithSeedAt(ts.packStartedAt, sc.key, () => scanPackItem(packer, orderId, line.barcode)),
        `${sc.key} scanPackItem(${line.name})`
      );
    }
  }

  const createdPkgIds: string[] = [];
  for (let pIdx = 0; pIdx < sc.packageTypes.length; pIdx++) {
    const pkgRes = assertOk(
      await runWithSeedAt(ts.packStartedAt, sc.key, () =>
        createPackage(packer, orderId, sc.packageTypes[pIdx], sc.packageWeightsKg[pIdx] ?? 1.0)
      ),
      `${sc.key} createPackage(${pIdx + 1})`
    );
    createdPkgIds.push(pkgRes.id);
  }

  for (let i = 0; i < orderAtPack.items.length; i++) {
    const line = orderAtPack.items[i];
    const pkgIdx = Math.min(sc.items[i]?.packageIndex ?? 0, createdPkgIds.length - 1);
    assertOk(
      await runWithSeedAt(ts.packStartedAt, sc.key, () =>
        assignItemToPackage(packer, orderId, createdPkgIds[pkgIdx], line.lineId)
      ),
      `${sc.key} assignItemToPackage(${line.name})`
    );
  }

  const pkgs = useHm.getState().packages.filter((p) => p.orderId === orderId);
  for (const pkg of pkgs) {
    for (const chk of pkg.checklist) {
      if (!chk.checked) {
        assertOk(
          await runWithSeedAt(ts.packCompletedAt, sc.key, () =>
            togglePackageChecklist(packer, orderId, pkg.id, chk.id)
          ),
          `${sc.key} togglePackageChecklist(${pkg.id})`
        );
      }
    }
    assertOk(
      await runWithSeedAt(ts.packCompletedAt, sc.key, () => printPackageLabel(packer, orderId, pkg.id)),
      `${sc.key} printPackageLabel(${pkg.id})`
    );
  }

  assertOk(
    await runWithSeedAt(ts.packCompletedAt, sc.key, () => completePacking(packer, orderId)),
    `${sc.key} completePacking`
  );

  // 6. QC checks all checklist items + verifies serials if present & passes
  const qcTask = useHm.getState().qcTasks.find((q) => q.orderId === orderId)!;
  for (const chk of qcTask.checklist) {
    if (!chk.checked) {
      assertOk(
        await runWithSeedAt(ts.qcPassedAt, sc.key, () => toggleQcChecklist(qc, qcTask.id, chk.id)),
        `${sc.key} toggleQcChecklist`
      );
    }
  }
  const serialMap: Record<string, string[]> = {};
  sc.items.forEach((spec, i) => {
    if (spec.serialNumbers?.length && orderAtPack.items[i]) {
      serialMap[orderAtPack.items[i].lineId] = spec.serialNumbers;
    }
  });
  assertOk(
    await runWithSeedAt(ts.qcPassedAt, sc.key, () =>
      passQc(qc, qcTask.id, Object.keys(serialMap).length ? serialMap : undefined)
    ),
    `${sc.key} passQc`
  );

  // 7. Ops assigns partner -> WH Manager confirms package handover -> Partner accepts, starts delivery & verifies code
  assertOk(
    await runWithSeedAt(ts.partnerAssignedAt, sc.key, () =>
      assignDeliveryPartner(ops, orderId, partner.id)
    ),
    `${sc.key} assignDeliveryPartner`
  );
  assertOk(
    await runWithSeedAt(ts.handoverAt, sc.key, () =>
      confirmHandover(whMgr, orderId, createdPkgIds, `Sample ${sc.key} handover`)
    ),
    `${sc.key} confirmHandover`
  );
  assertOk(
    await runWithSeedAt(ts.handoverAt, sc.key, () => acceptDeliveryAssignment(partner, orderId)),
    `${sc.key} acceptDeliveryAssignment`
  );
  assertOk(
    await runWithSeedAt(ts.outForDeliveryAt, sc.key, () => startDelivery(partner, orderId)),
    `${sc.key} startDelivery`
  );

  const orderOutForDel = useHm.getState().orders.find((o) => o.id === orderId)!;
  const code = orderOutForDel.deliveryCode;
  if (!code) throw new Error(`${sc.key}: missing generated deliveryCode.`);
  const cashCollected = sc.paymentMethod === "cod" ? orderOutForDel.amounts.finalPayable : undefined;

  assertOk(
    await runWithSeedAt(ts.deliveredAt, sc.key, () =>
      verifyDeliveryCodeAndDeliver(partner, orderId, code, {
        cashCollected,
        photoRef: `POD-${orderId}.jpg`,
      })
    ),
    `${sc.key} verifyDeliveryCodeAndDeliver`
  );

  // 8. S1 prepaid weight-adjustment refund release OR S3 COD deposit -> FIN-202 verify -> FIN-201 settle
  if (sc.refundWeightAdjustment) {
    const finExec = actorOf(sc.actors.financeExecId ?? "FIN-202");
    const finMgr = actorOf(sc.actors.financeManagerId ?? "FIN-201");
    const rf = useHm.getState().refunds.find((r) => r.orderId === orderId && r.source === "weight_adjustment");
    if (rf) {
      assertOk(
        await runWithSeedAt(ts.postAction1At!, sc.key, () => reviewRefund(finExec, rf.id)),
        `${sc.key} reviewRefund`
      );
      assertOk(
        await runWithSeedAt(ts.postAction2At!, sc.key, () => approveRefund(finMgr, rf.id)),
        `${sc.key} approveRefund`
      );
      assertOk(
        await runWithSeedAt(ts.postAction3At!, sc.key, () => releaseRefund(finMgr, rf.id)),
        `${sc.key} releaseRefund`
      );
    }
  }

  if (sc.codSettle) {
    const finExec = actorOf(sc.actors.financeExecId ?? "FIN-202");
    const finMgr = actorOf(sc.actors.financeManagerId ?? "FIN-201");
    const deliveredOrder = useHm.getState().orders.find((o) => o.id === orderId)!;
    const dep = assertOk(
      await runWithSeedAt(ts.postAction1At!, sc.key, () =>
        submitCodDeposit(partner, [orderId], deliveredOrder.amounts.finalPayable, `COD-${sc.key}-BAG`)
      ),
      `${sc.key} submitCodDeposit`
    );
    assertOk(
      await runWithSeedAt(ts.postAction2At!, sc.key, () => verifyCodDeposit(finExec, dep.id)),
      `${sc.key} verifyCodDeposit`
    );
    assertOk(
      await runWithSeedAt(ts.postAction3At!, sc.key, () =>
        approveCodSettlement(finMgr, dep.id, `Settled sample ${sc.key}`)
      ),
      `${sc.key} approveCodSettlement`
    );
  }

  return orderId;
}

/**
 * Replays scenarios S1–S5 through the real API / performAction pipeline.
 * Idempotent per scenario key, transactional rollback on failure.
 */
export async function seedSampleOrders(actor: HmActor = actorOf("ADM-001")): Promise<
  ApiResult<{ seededKeys: string[]; skippedKeys: string[]; orderIds: string[]; errors: string[] }>
> {
  if (actor.role !== "super_admin") {
    return {
      ok: false,
      error: { code: "FORBIDDEN", message: "Only Super Admin can load sample orders." },
    };
  }
  const scenarios = buildSampleScenarios(new Date());
  const seededKeys: string[] = [];
  const skippedKeys: string[] = [];
  const orderIds: string[] = [];
  const errors: string[] = [];

  for (const sc of scenarios) {
    const existing = useHm
      .getState()
      .orders.find((o) => o.source === "sample" && o.scenarioKey === sc.key);
    if (existing) {
      skippedKeys.push(sc.key);
      orderIds.push(existing.id);
      continue;
    }

    const snapshot = useHm.getState();
    try {
      const orderId = await replayOneScenario(sc);
      seededKeys.push(sc.key);
      orderIds.push(orderId);
    } catch (err) {
      // Roll back partial changes from failed scenario
      useHm.setState({
        counters: snapshot.counters,
        orders: snapshot.orders,
        payments: snapshot.payments,
        stock: snapshot.stock,
        stockMovements: snapshot.stockMovements,
        pickingTasks: snapshot.pickingTasks,
        packingTasks: snapshot.packingTasks,
        qcTasks: snapshot.qcTasks,
        packages: snapshot.packages,
        deliveryAssignments: snapshot.deliveryAssignments,
        handoverLedger: snapshot.handoverLedger,
        codCollections: snapshot.codCollections,
        codDeposits: snapshot.codDeposits,
        returns: snapshot.returns,
        refunds: snapshot.refunds,
        supportCases: snapshot.supportCases,
        exceptions: snapshot.exceptions,
        stockAdjustments: snapshot.stockAdjustments,
        stockTakes: snapshot.stockTakes,
        notifications: snapshot.notifications,
        auditLog: snapshot.auditLog,
        wallets: snapshot.wallets,
      });
      useOrders.setState({
        orders: snapshot.orders.map((o) => toLegacyPlacedOrder(o, snapshot.refunds)),
      });
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${sc.key}: ${msg}`);
      return {
        ok: false,
        error: { code: "VALIDATION_ERROR", message: `Failed seeding ${sc.key}: ${msg}` },
      };
    }
  }

  if (seededKeys.length > 0) {
    recordAdminSeedAudit(
      actor,
      "seed_sample_orders",
      `Seeded ${seededKeys.length} sample delivered order(s): ${seededKeys.join(", ")}`,
      String(skippedKeys.length),
      String(seededKeys.length + skippedKeys.length)
    );
  }

  return {
    ok: true,
    data: { seededKeys, skippedKeys, orderIds, errors },
    message:
      seededKeys.length > 0
        ? `${seededKeys.length} sample order(s) loaded (${seededKeys.join(", ")}).`
        : "All 5 sample orders are already loaded.",
  };
}
