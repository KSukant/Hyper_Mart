import { MASTER_ADMIN_PRODUCTS } from "@/data/catalog";

export interface AdminProduct {
  id: string;
  name: string;
  sku: string;
  brand: string;
  category: string;
  domain: "food" | "fashion" | "electronics" | "beauty";
  packSize: string;
  price: number;
  compareAtPrice?: number;
  stock: number;
  offer?: string;
  status: "Active" | "Pending" | "Restricted" | "Draft";
  image: string;
  description: string;
  lowStockThreshold: number;
  variants: { color?: string; size?: string; sku: string; price: number; stock: number }[];
  compliance: { meetsStandards: boolean; nonHazardous: boolean; packagingComplies: boolean };
}

export const ADMIN_PRODUCTS: AdminProduct[] = MASTER_ADMIN_PRODUCTS;

export interface ExceptionItem {
  id: string;
  title: string;
  description: string;
  category: "Orders" | "Inventory" | "Payments" | "Refunds" | "Customer care";
  severity: "Critical" | "High" | "Medium" | "Low";
  age: string;
  owner: string;
  ownerInitials: string;
  actionText: string;
  href: string;
}

export const EXCEPTION_ITEMS: ExceptionItem[] = [];

export interface BrandAgreement {
  id: string;
  name: string;
  domain: string;
  activeSkus: number;
  agreementId: string;
  agreementPeriod: string;
  nextBuyingWindow: string;
  daysRemaining: number;
  complianceStatus: "Compliant" | "Needs attention";
  stockHealth: "Healthy" | "At risk" | "Low stock";
}

export const BRAND_AGREEMENTS: BrandAgreement[] = [];

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  brand: string;
  itemsCount: number;
  value: number;
  expectedArrival: string;
  receivingStatus: "In transit" | "At warehouse" | "Receiving in progress" | "Completed" | "Draft";
  facility: string;
}

export const PURCHASE_ORDERS: PurchaseOrder[] = [];

export interface InventoryMovement {
  id: string;
  dateTime: string;
  sku: string;
  product: string;
  brand: string;
  batch: string;
  openingQty: number;
  receivedQty: number;
  reservedQty: number;
  adjustedQty: number;
  closingQty: number;
  reason: string;
  staffMember: string;
}

export const INVENTORY_MOVEMENTS: InventoryMovement[] = [];

export interface InventoryAlert {
  id: string;
  sku: string;
  productName: string;
  brand: string;
  packSize: string;
  priority: "High" | "Medium" | "Low";
  currentStock: number;
  reorderLevel: number;
  daysRemaining?: number;
  demandTrend: "Increasing" | "Stable" | "Declining";
  trendPercentage: string;
  warehouse: string;
  aisle: string;
}

export const INVENTORY_ALERTS: InventoryAlert[] = [];

export interface AdminOrder {
  id: string;
  orderNumber: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  address: string;
  value: number;
  paymentMethod: "UPI" | "Card" | "COD" | "NetBanking";
  paymentUtr?: string;
  stage: "Packed" | "Picking" | "Out for delivery" | "Delivered" | "Exception";
  deliverySlot: string;
  date: string;
  warehouse: string;
  health: "On track" | "Review" | "Exception";
  itemsCount: number;
  items: { name: string; brand: string; qty: number; price: number; image?: string }[];
  timeline: { title: string; time: string; completed: boolean }[];
  notes: { id: string; author: string; time: string; content: string }[];
}

export const ADMIN_ORDERS: AdminOrder[] = [];

export interface RefundClaim {
  id: string;
  orderNumber: string;
  customerName: string;
  customerCity: string;
  reason: string;
  amount: number;
  complaintId: string;
  policyEligibility: "Eligible" | "Needs review" | "Not eligible";
  approvalTier: "Support" | "Admin" | "Super admin";
  status: "Pending" | "Approved" | "Declined";
  date: string;
}

export const REFUND_CLAIMS: RefundClaim[] = [];

export interface PaymentRecord {
  id: string;
  dateTime: string;
  orderNumber: string;
  paymentUtr: string;
  method: "UPI" | "COD" | "Card" | "Refund";
  amount: number;
  status: "Success" | "Collected" | "Failed" | "Processed";
  reconciliationStatus: "Matched" | "Not matched" | "Exception";
  remarks: string;
}

export const PAYMENT_RECORDS: PaymentRecord[] = [];

export interface AuditEvent {
  id: string;
  time: string;
  user: string;
  event: string;
  details: string;
}

export const AUDIT_EVENTS: AuditEvent[] = [];
