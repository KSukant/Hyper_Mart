import { Link } from "react-router";
import { MotionBanner } from "@/components/portal/MotionBanner";
import { LiveSupportDeskView } from "@/components/portal/SupportPanels";

export default function SupportDashboardPage() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black text-gray-950 tracking-tight">Support Desk &amp; Case Queue</h1>
          <p className="text-xs text-gray-500 mt-1">
            Look up customers and orders, reply to open cases, and add internal notes.
          </p>
        </div>
        <Link
          to="/portal/returns-refunds"
          className="rounded-xl border border-emerald-700/30 bg-white px-3.5 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-50"
        >
          Returns &amp; Reverse Pickups →
        </Link>
      </div>
      <MotionBanner text="Customer Support Operations — replies appear directly on the customer's order page." />
      <LiveSupportDeskView />
    </div>
  );
}
