import { Link } from "react-router";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { FitPanel } from "@/components/fit/FitPanel";
import type { Product } from "@/types";
import type { PdpSelection } from "../types";

interface CompatibilityModalProps {
  open: boolean;
  onClose: () => void;
  product: Product;
  selection: PdpSelection;
  onSave: (updated: Partial<PdpSelection>) => void;
}

/** Fit check from the product page. The answer comes from the compatibility matrix, never from a guess. */
export function CompatibilityModal({ open, onClose, product }: CompatibilityModalProps) {
  if (!open) return null;
  return (
    <BottomSheet open onClose={onClose} title="Does it fit your device?">
      <div className="space-y-3 p-4">
        <FitPanel slug={product.slug} />
        <p className="text-xs text-muted">
          Fit is only shown when we've confirmed it for your model.{" "}
          <Link to="/account/devices" className="font-bold text-primary underline" onClick={onClose}>
            Manage my devices
          </Link>
        </p>
      </div>
    </BottomSheet>
  );
}
