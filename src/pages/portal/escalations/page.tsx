import { LiveSupportDeskView } from "@/components/portal/SupportPanels";

export default function EscalationsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-gray-950 tracking-tight">Management Escalations</h1>
        <p className="text-xs text-gray-500 mt-1">Escalated and routed support cases requiring Support Lead review.</p>
      </div>
      <LiveSupportDeskView initialFilter="escalations" />
    </div>
  );
}
