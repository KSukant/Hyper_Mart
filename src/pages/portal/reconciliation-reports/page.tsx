import { LiveCodSettlementView, LivePaymentLedgerView, LiveReconciliationView } from "@/components/portal/FinancePanels";

export default function ReconciliationReportsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-gray-950 tracking-tight">Financial Reconciliation</h1>
        <p className="text-xs text-gray-500 mt-1">
          Live variance checks comparing COD collections, bank deposits, payments, and released refunds.
        </p>
      </div>
      <LiveReconciliationView />
      <LiveCodSettlementView />
      <LivePaymentLedgerView />
    </div>
  );
}
