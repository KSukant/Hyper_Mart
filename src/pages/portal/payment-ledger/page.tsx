import { MotionBanner } from "@/components/portal/MotionBanner";
import { LivePaymentLedgerView } from "@/components/portal/FinancePanels";

export default function PaymentLedgerPage() {
  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-black text-gray-950 tracking-tight">Payment Ledger</h1>
            <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200">
              Live Store
            </span>
          </div>
          <p className="text-xs text-gray-500 mt-1">
            Payment transactions created at checkout, settlement state, and gateway reference tracking.
          </p>
        </div>
      </div>
      <MotionBanner text="Customer Payments & Gateway Ledger — payment status tracked independently from fulfilment status." />
      <LivePaymentLedgerView />
    </div>
  );
}
