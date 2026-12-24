import { useEffect } from "react";
import { Link } from "react-router";
import { isApiDataSource } from "@/lib/api/http";
import { selectedDevice, useFit } from "@/lib/api/fit";
import { useAuth } from "@/store";

/** Under an accessory cart line: warning with "Remove" / "It's for another device", or a soft note. */
export function FitCartNote({ productId, onRemove }: { productId: string; onRemove: () => void }) {
  const customerId = useAuth((s) => s.customerId);
  const loaded = useFit((s) => s.loaded);
  const load = useFit((s) => s.load);
  const status = useFit((s) => s.fitMap[productId]);
  const acked = useFit((s) => s.ackedProducts.includes(productId));
  const ack = useFit((s) => s.ack);
  const device = useFit(selectedDevice);
  const hasDevices = useFit((s) => s.devices.length > 0);
  useEffect(() => {
    if (customerId && !loaded) void load();
  }, [customerId, loaded, load]);

  if (!isApiDataSource() || !customerId || !loaded) return null;
  // No device saved: only accessories show the prompt, and only accessories are in fitMap once a device exists.
  if (!hasDevices) return null;
  if (!status || !device) return null;

  if (status === "not_compatible") {
    if (acked)
      return <p className="mt-1 px-1 text-xs text-muted">For another device</p>;
    return (
      <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        <span className="font-semibold">
          This doesn't fit your <strong>{device.device.label}</strong>
        </span>
        <span className="ml-auto flex gap-2">
          <button type="button" className="min-h-[44px] rounded-xl border border-amber-400 px-3 font-bold" onClick={onRemove}>
            Remove
          </button>
          <button type="button" className="min-h-[44px] rounded-xl bg-[#085A2E] px-3 font-bold text-white" onClick={() => ack(productId)}>
            It's for another device
          </button>
        </span>
      </div>
    );
  }
  if (status === "unknown")
    return <p className="mt-1 px-1 text-xs text-muted">Fit not confirmed for your {device.device.label}</p>;
  return null;
}

/** Cart-level prompt when the customer has no saved device and the cart has accessories. */
export function FitNoDevicePrompt() {
  const customerId = useAuth((s) => s.customerId);
  const loaded = useFit((s) => s.loaded);
  const hasDevices = useFit((s) => s.devices.length > 0);
  if (!isApiDataSource() || !customerId || !loaded || hasDevices) return null;
  return (
    <p className="mt-1 px-1 text-xs text-muted">
      <Link to="/account/devices" className="font-bold text-primary underline">
        Add your phone to check fit
      </Link>
    </p>
  );
}
