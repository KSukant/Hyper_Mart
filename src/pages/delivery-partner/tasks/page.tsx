import { DeliveryHubPanel } from "@/components/hub/HubPanels";

export default function DeliveryTasksPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black text-gray-900">Delivery Tasks</h1>
        <p className="text-xs text-gray-500 mt-0.5">
          Accept assignments, start deliveries after warehouse handover, verify customer 4-digit codes, and record COD collections.
        </p>
      </div>
      <DeliveryHubPanel />
    </div>
  );
}
