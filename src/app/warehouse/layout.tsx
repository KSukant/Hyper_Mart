import type { Metadata } from "next";
import { StaffGate } from "@/components/hub/StaffGate";

export const metadata: Metadata = {
  title: { default: "HyperMart Warehouse", template: "%s | HyperMart Warehouse" },
};

export default function WarehouseLayout({ children }: { children: React.ReactNode }) {
  return <StaffGate>{children}</StaffGate>;
}
