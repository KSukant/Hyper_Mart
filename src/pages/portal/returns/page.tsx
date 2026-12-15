import { LiveReturnsDeskView } from "@/components/portal/SupportPanels";

export default function SupportReturnsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-gray-950 tracking-tight">Return Requests</h1>
        <p className="text-xs text-gray-500 mt-1">Approve or reject customer return requests and assign reverse pickups.</p>
      </div>
      <LiveReturnsDeskView />
    </div>
  );
}
