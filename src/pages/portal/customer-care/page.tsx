import { LiveSupportDeskView } from "@/components/portal/SupportPanels";

export default function CustomerCarePage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-gray-950 tracking-tight">Customer Care &amp; Case Resolution</h1>
        <p className="text-xs text-gray-500 mt-1">Live customer lookup, order history, and active support conversations.</p>
      </div>
      <LiveSupportDeskView />
    </div>
  );
}
