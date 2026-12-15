import type { Metadata } from "next";
import { PortalChooser } from "@/components/hub/StaffLoginView";

export const metadata: Metadata = { title: "Choose your portal" };

export default function LoginChooserPage() {
  return <PortalChooser />;
}
