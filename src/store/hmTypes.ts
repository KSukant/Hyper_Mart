import type { CartItem, Department, Order, OrderStatus, SavedAddress } from "@/types";
import type { StaffPortal, StaffRole } from "@/lib/staff";
import type { OperationalSettings } from "@/data/settings";

export type HmOrderStatus =
  | "placed"
  | "confirmed"
  | "on_hold"
  | "released"
  | "picking"
  | "exception"
  | "picked"
  | "packing"
  | "sent_back"
  | "packed"
  | "qc_pending"
  | "qc_failed"
  | "qc_hold"
  | "qc_passed"
  | "ready_for_dispatch"
  | "assigned_to_partner"
  | "handed_over"
  | "out_for_delivery"
  | "delivered"
  | "delivery_failed"
  | "reattempt_scheduled"
  | "returned_to_warehouse"
  | "cancelled";

export type HmItemStatus =
  | "normal"
  | "short_picked"
  | "damaged"
  | "cancelled"
  | "substituted"
  | "weight_adjusted";

export type HmPaymentMethod = "upi" | "card" | "netbanking" | "wallet" | "cod" | "bank_transfer";

export type HmPaymentStatus =
  | "initiated"
  | "pending"
  | "successful"
  | "failed"
  | "refunded"
  | "partially_refunded";

export type HmReturnStatus =
  | "requested"
  | "approved"
  | "rejected"
  | "pickup_assigned"
  | "collected"
  | "handed_to_warehouse"
  | "inspected_accepted"
  | "inspected_damaged";

export type HmRefundStatus =
  | "requested"
  | "under_review"
  | "approved"
  | "rejected"
  | "processing"
  | "successful"
  | "failed";

export type HmCodCollectionStatus = "recorded" | "deposit_submitted" | "verified" | "settled" | "mismatch";
export type HmCodDepositStatus = "submitted" | "verified" | "mismatch" | "settled";
export type HmSupportStatus = "open" | "in_progress" | "routed" | "resolved" | "closed";

export interface CatalogOverride {
  price?: number;
  mrp?: number;
  memberPrice?: number;
  active?: boolean;
  name?: string;
  description?: string;
}

export type RecordSource = "real" | "sample";

export interface HmActor {
  id: string; // employeeId or customerId or "system"
  name: string;
  role: StaffRole | "customer" | "system";
  portal?: StaffPortal | "customer";
}

export interface HmOrderLine {
  lineId: string;
  productId: string;
  sku: string;
  barcode: string;
  variantKey: string;
  department: Department;
  name: string;
  image: string;
  bin: string;
  batchNo?: string;
  expiryDate?: string;
  serialNo?: string;
  serialTracked?: boolean;
  serialNumbers?: string[];
  handling: string[];
  returnPolicyId: string;
  returnPolicyVersion: number;
  qtyOrdered: number;
  unitPrice: number; // integer rupees
  lineTotal: number; // integer rupees
  soldByWeight: boolean;
  estimatedWeightGrams?: number;
  actualWeightGrams?: number;
  weightOverrideBy?: string;
  pickedQty: number;
  shortQty: number;
  shortReason?: string;
  scannedAtPick: boolean;
  scannedAtPackQty: number;
  packageId?: string;
  itemStatus: HmItemStatus;
  grade?: "A" | "B" | "C";
  ripeness?: "raw" | "ready_to_eat" | "very_ripe";
  substitution?: CartItem["substitution"];
}

export interface HmStatusHistoryEntry {
  from: HmOrderStatus | "none";
  to: HmOrderStatus;
  at: string; // ISO UTC
  by: string;
  role: string;
  note?: string;
}

export interface HmOrder {
  id: string; // HM-YYMMDD-NNNN
  source?: RecordSource;
  scenarioKey?: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  address: SavedAddress;
  cityId: string;
  warehouseId: string;
  slot: { date: string; slotId: string; slotLabel: string };
  items: HmOrderLine[];
  paymentMethod: HmPaymentMethod;
  paymentStatus: HmPaymentStatus;
  paymentId: string;
  status: HmOrderStatus;
  amounts: {
    itemsTotal: number;
    delivery: number;
    coldChain: number;
    heavy: number;
    cod: number;
    discount: number;
    gstIncluded: number;
    payable: number;
    finalPayable: number;
  };
  createdAt: string;
  updatedAt: string;
  statusHistory: HmStatusHistoryEntry[];
  cancellation?: {
    by: string;
    role: string;
    reason: string;
    at: string;
  };
  deliveryCode?: string; // 4-digit random code generated at out_for_delivery
  deliveryCodeAttempts: number;
  deliveryCodeLocked: boolean;
  assignedPickerId?: string;
  assignedPackerId?: string;
  assignedQcId?: string;
  assignedPartnerId?: string;
  gift?: { recipientName: string; message: string; hidePrice: boolean };
  installationSlot?: string;
  notes: string[];
  /** api mode: the backend's verdict on whether Operations may release this order now. */
  releaseEligible?: boolean;
  // Compatibility projection helpers for customer order pages
  legacyLines?: Order["lines"];
  legacyStatus?: OrderStatus;
}

export interface HmPayment {
  id: string;
  source?: RecordSource;
  orderId: string;
  method: HmPaymentMethod;
  amount: number;
  status: HmPaymentStatus;
  createdAt: string;
  updatedAt: string;
  reference: string;
  failureReason?: string;
}

export interface HmStockRecord {
  sku: string; // `${productId}:${variantKey}`
  /** api mode: the backend's SKU code for this row. */
  skuCode?: string;
  productId: string;
  variantKey: string;
  warehouseId: string;
  barcode: string;
  name: string;
  department: Department;
  image: string;
  bin: string;
  aisle: string;
  zone: string;
  onHand: number;
  reserved: number;
  picked: number;
  packed: number;
  damaged: number;
  reorderLevel: number;
  batchNo?: string;
  mfgDate?: string;
  expiryDate?: string;
  restockDate?: string;
}

export type HmStockState = "available" | "reserved" | "picked" | "packed" | "sold" | "damaged" | "onHand";
export type HmStockMovementReason =
  | "reserved"
  | "released"
  | "picked"
  | "packed"
  | "dispatched"
  | "returned"
  | "damaged"
  | "received"
  | "adjustment";

export interface HmStockMovement {
  id: string;
  source?: RecordSource;
  sku: string;
  warehouseId: string;
  qty: number; // + / -
  fromState: HmStockState;
  toState: HmStockState;
  reason: HmStockMovementReason;
  reference: string;
  by: string;
  at: string;
}

export interface HmPickingTask {
  id: string;
  source?: RecordSource;
  orderId: string;
  warehouseId: string;
  assignedTo?: string;
  status: "unassigned" | "assigned" | "in_progress" | "completed" | "blocked";
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  completedBy?: string;
  notes?: string;
}

export interface HmPackingTask {
  id: string;
  source?: RecordSource;
  orderId: string;
  warehouseId: string;
  assignedTo?: string;
  status: "unassigned" | "assigned" | "in_progress" | "completed" | "sent_back";
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  completedBy?: string;
  sendBackReason?: string;
  notes?: string;
}

export interface HmPackageChecklistItem {
  id: string;
  label: string;
  checked: boolean;
}

export interface HmPackage {
  id: string; // `${orderId}-P1`
  source?: RecordSource;
  orderId: string;
  sequence: number;
  itemLineIds: string[];
  packagingType: "Paper bag" | "Box S" | "Box M" | "Box L" | "Insulated cold box";
  weightKg: number;
  checklist: HmPackageChecklistItem[];
  labelPrinted: boolean;
  labelPrintedAt?: string;
  sealed: boolean;
  sealedAt?: string;
}

export interface HmQcTask {
  id: string;
  source?: RecordSource;
  orderId: string;
  warehouseId: string;
  assignedTo?: string;
  status: "pending" | "assigned" | "passed" | "failed" | "hold";
  checklist: HmPackageChecklistItem[];
  serialNumbers?: Record<string, string[]>;
  reason?: string;
  evidencePhoto?: string;
  linkedPriorQcId?: string;
  invoiceNo?: string;
  createdAt: string;
  completedAt?: string;
  completedBy?: string;
}

export interface HmDeliveryAssignment {
  id: string;
  source?: RecordSource;
  orderId: string;
  warehouseId: string;
  partnerId: string;
  status:
    | "assigned"
    | "accepted"
    | "rejected"
    | "handed_over"
    | "out_for_delivery"
    | "delivered"
    | "failed"
    | "reattempt_scheduled"
    | "returned_to_warehouse";
  packageIds: string[];
  collectedPackageIds: string[];
  codExpected: number;
  attempts: Array<{ at: string; status: string; reason?: string; codeEntered?: string }>;
  failureReason?: string;
  rejectReason?: string;
  proof?: {
    deliveredAt: string;
    partnerId: string;
    partnerName: string;
    photoRef?: string;
    location?: { lat: number; lng: number };
    recipientNote?: string;
  };
  assignedAt: string;
  updatedAt: string;
}

export interface HmHandoverEntry {
  id: string;
  source?: RecordSource;
  packageId: string;
  orderId: string;
  fromStaffId: string;
  toPartnerId: string;
  direction: "outbound" | "reverse_return";
  at: string;
  conditionNote?: string;
}

export interface HmCodCollection {
  id: string;
  source?: RecordSource;
  orderId: string;
  partnerId: string;
  expected: number;
  collected: number;
  difference: number;
  reason?: string;
  at: string;
  status: HmCodCollectionStatus;
  depositId?: string;
}

export interface HmCodDeposit {
  id: string;
  source?: RecordSource;
  partnerId: string;
  amount: number;
  reference: string;
  orderIds: string[];
  status: HmCodDepositStatus;
  mismatchType?: string;
  mismatchNote?: string;
  submittedAt: string;
  verifiedBy?: string;
  verifiedAt?: string;
  approvedBy?: string;
  approvedAt?: string;
}

export interface HmReturn {
  id: string;
  source?: RecordSource;
  orderId: string;
  lineIds: string[];
  customerId: string;
  reason: string;
  evidence?: string;
  status: HmReturnStatus;
  amount: number;
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
  pickupPartnerId?: string;
  collectedAt?: string;
  pickupCondition?: string;
  handedToWarehouseAt?: string;
  inspectionResult?: "restock" | "damaged" | "refurbish";
  inspectedBy?: string;
  inspectedAt?: string;
  refundId?: string;
  createdAt: string;
}

export interface HmRefund {
  id: string;
  recordSource?: RecordSource;
  orderId: string;
  returnId?: string;
  source: "cancellation" | "return" | "weight_adjustment" | "shortage";
  amount: number;
  method: HmPaymentMethod;
  status: HmRefundStatus;
  reason: string;
  preparedBy?: string;
  preparedAt?: string;
  approvedBy?: string;
  approvedAt?: string;
  releasedBy?: string;
  releasedAt?: string;
  rejectedBy?: string;
  rejectedReason?: string;
  createdAt: string;
}

export interface HmSupportMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderRole: string;
  visibility: "customer" | "internal";
  body: string;
  at: string;
}

export interface HmSupportCase {
  id: string;
  source?: RecordSource;
  customerId: string;
  customerName: string;
  customerPhone: string;
  orderId: string;
  category: "Complaint" | "Return" | "Payment" | "Delivery" | "Quality" | "Other";
  priority: "Critical" | "High" | "Medium" | "Low";
  status: HmSupportStatus;
  routedTo?: "warehouse" | "finance" | "operations";
  assignedTo?: string;
  messages: HmSupportMessage[];
  createdAt: string;
  slaDueAt: string;
  resolvedAt?: string;
  resolvedBy?: string;
}

export interface HmException {
  id: string;
  source?: RecordSource;
  orderId: string;
  warehouseId: string;
  type: "shortage" | "damage" | "pack_send_back" | "qc_fail" | "qc_hold" | "delivery_failed" | "delivery_lock";
  stage: string;
  raisedBy: string;
  assignedTo?: string;
  status: "open" | "resolved";
  description: string;
  resolution?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  createdAt: string;
}

export interface HmStockAdjustment {
  id: string;
  sku: string;
  warehouseId: string;
  qtyDelta: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  requestedBy: string;
  requestedAt: string;
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
}

export interface HmStockTake {
  id: string;
  warehouseId: string;
  by: string;
  at: string;
  counts: Array<{ sku: string; expected: number; counted: number; variance: number }>;
}

export interface HmNotification {
  id: string;
  source?: RecordSource;
  targetRole?: StaffRole | "all";
  targetUser?: string;
  type: "info" | "action" | "warning" | "critical";
  message: string;
  link: string;
  read: boolean;
  at: string;
}

export interface HmAuditEntry {
  id: string;
  source?: RecordSource;
  actor: string;
  role: string;
  action: string;
  entity: string;
  entityId: string;
  before?: string;
  after?: string;
  reason?: string;
  at: string;
}

export interface HmCounters {
  orderDayKey: string;
  orderDaySeq: number;
  seq: Record<string, number>;
}
