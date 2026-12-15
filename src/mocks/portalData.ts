import {
  SupportCase,
  ComplaintDetail,
  ReturnRefundCase,
  WarrantyCase,
  EscalationCase,
  PaymentLedgerEntry,
  CODSettlementEntry,
  RefundProcessingEntry,
  PaymentExceptionEntry,
  ReconciliationReport,
  AuditHistoryEvent,
  TeamAgent,
  PortalNotification,
} from '@/types/portal';
import { STAFF, ROLES } from '@/lib/staff';

export const INITIAL_SUPPORT_CASES: SupportCase[] = [];

export const INITIAL_COMPLAINT_DETAIL: ComplaintDetail = {
  id: '',
  caseNumber: '',
  priority: 'Low',
  dueIn: '—',
  customerName: 'No active complaint',
  memberTier: '—',
  priorCases: 0,
  orderValue: 0,
  paymentMethod: '—',
  assignedOwner: 'Unassigned',
  ownerStatus: '—',
  productName: '—',
  sku: '—',
  orderNumber: '—',
  shipmentNumber: '—',
  issue: 'No open complaint selected.',
  evidenceSummary: '—',
  policyCategory: '—',
  customerAsk: '—',
  managerRequired: false,
  originalMessage: '',
  policyResult: '—',
  resolutionOptions: [],
  timeline: [],
  customerPhotos: [],
  warehousePhotoStatus: 'Not required',
  lastAction: '—',
  actor: '—',
};

export const INITIAL_RETURNS_REFUNDS: ReturnRefundCase[] = [];
export const INITIAL_WARRANTY_CASES: WarrantyCase[] = [];
export const INITIAL_ESCALATIONS: EscalationCase[] = [];
export const INITIAL_PAYMENT_LEDGER: PaymentLedgerEntry[] = [];
export const INITIAL_COD_SETTLEMENTS: CODSettlementEntry[] = [];
export const INITIAL_REFUND_PROCESSING: RefundProcessingEntry[] = [];
export const INITIAL_PAYMENT_EXCEPTIONS: PaymentExceptionEntry[] = [];
export const INITIAL_RECONCILIATION_REPORTS: ReconciliationReport[] = [];
export const INITIAL_AUDIT_EVENTS: AuditHistoryEvent[] = [];

export const INITIAL_TEAM_AGENTS: TeamAgent[] = STAFF.filter((s) => {
  const portal = ROLES[s.role].portal;
  return portal === 'support' || portal === 'finance' || portal === 'operations';
}).map((s) => {
  const portal = ROLES[s.role].portal;
  return {
    id: s.employeeId,
    name: s.name,
    role: ROLES[s.role].label,
    status: 'Online',
    casesCount: 0,
    slaRiskCount: 0,
    csat: 0,
    workloadPercent: 0,
    assignedQueues: portal.toUpperCase(),
    skills: [s.role],
    shiftHours: 'IST Shift',
    coachingTopic: 'Standard SOP',
  };
});

export const INITIAL_PORTAL_NOTIFICATIONS: PortalNotification[] = [];
