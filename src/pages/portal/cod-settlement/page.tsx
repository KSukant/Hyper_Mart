import { MotionBanner } from "@/components/portal/MotionBanner";
import { LiveCodSettlementView } from "@/components/portal/FinancePanels";

export default function CODSettlementPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-gray-950 tracking-tight">COD Settlement</h1>
        <p className="text-xs text-gray-500 mt-1">
          Verify delivery partner COD cash collections, submitted deposit batches, and variance settlements.
        </p>
      </div>
      <MotionBanner text="COD Reconciliation — Finance Executive verifies deposits; Finance Manager approves settlement." />
      <LiveCodSettlementView />
    </div>
  );
}
