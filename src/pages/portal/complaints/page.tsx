import { LiveSupportDeskView } from "@/components/portal/SupportPanels";

export default function ComplaintsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-gray-950 tracking-tight">Customer Complaints</h1>
        <p className="text-xs text-gray-500 mt-1">Investigate customer complaints, send replies, or route to warehouse/finance.</p>
      </div>
      <LiveSupportDeskView />
    </div>
  );
}
