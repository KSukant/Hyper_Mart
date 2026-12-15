import { MotionBanner } from "@/components/portal/MotionBanner";
import { LiveRefundProcessingView } from "@/components/portal/FinancePanels";

export default function RefundProcessingPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-gray-950 tracking-tight">Refund Processing</h1>
        <p className="text-xs text-gray-500 mt-1">
          Two-step verification: Finance Executive verifies requests; Finance Manager approves and releases payouts.
        </p>
      </div>
      <MotionBanner text="Refund Governance — auto-created by prepaid cancellations, returns, shortages & weight adjustments." />
      <LiveRefundProcessingView />
    </div>
  );
}
