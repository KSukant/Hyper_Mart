import { LiveSupportDeskView } from "@/components/portal/SupportPanels";

export default function WarrantyRepairPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-gray-950 tracking-tight">Warranty &amp; Repair Support</h1>
        <p className="text-xs text-gray-500 mt-1">Appliance and electronics support cases, replacements, and service coordination.</p>
      </div>
      <LiveSupportDeskView initialFilter="warranty" />
    </div>
  );
}
