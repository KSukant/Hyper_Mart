import { MotionBanner } from "@/components/portal/MotionBanner";
import { LiveReconciliationView } from "@/components/portal/FinancePanels";

export default function PaymentExceptionsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-gray-950 tracking-tight">Payment Exceptions</h1>
        <p className="text-xs text-gray-500 mt-1">Computed mismatches across COD collections, deposits, and refunds.</p>
      </div>
      <MotionBanner text="Exception Watch — mismatches computed directly from live orders, collections, deposits & refunds." />
      <LiveReconciliationView />
    </div>
  );
}
