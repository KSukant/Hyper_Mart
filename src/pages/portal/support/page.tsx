import { MotionBanner } from "@/components/portal/MotionBanner";
import { LiveReturnsDeskView, LiveSupportDeskView } from "@/components/portal/SupportPanels";

export default function SupportDashboardPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-gray-950 tracking-tight">Support Desk &amp; Case Queue</h1>
        <p className="text-xs text-gray-500 mt-1">
          Look up customers and orders, reply to open cases, add internal notes, and manage return approvals.
        </p>
      </div>
      <MotionBanner text="Customer Support Operations — replies appear directly on the customer's order page." />
      <LiveSupportDeskView />
      <LiveReturnsDeskView />
    </div>
  );
}
