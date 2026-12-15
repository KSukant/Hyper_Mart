import { LiveReturnsDeskView } from "@/components/portal/SupportPanels";

export default function ReturnsRefundsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-gray-950 tracking-tight">Returns &amp; Reverse Pickup Approvals</h1>
        <p className="text-xs text-gray-500 mt-1">
          Review customer return requests against return windows and assign reverse pickups to delivery partners.
        </p>
      </div>
      <LiveReturnsDeskView />
    </div>
  );
}
