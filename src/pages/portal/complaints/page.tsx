import { LiveSupportDeskView } from "@/components/portal/SupportPanels";

export default function ComplaintsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-gray-950 tracking-tight">Customer Complaints &amp; Resolution</h1>
        <p className="text-xs text-gray-500 mt-1">Manage fresh-produce quality, missing, wrong, and damaged item complaints from the live backend queue.</p>
      </div>
      <LiveSupportDeskView initialFilter="complaints" />
    </div>
  );
}
