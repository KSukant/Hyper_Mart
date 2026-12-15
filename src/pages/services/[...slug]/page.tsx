import { useParams } from "react-router";
import { ElectronicsServicesView } from "@/components/services/ElectronicsServicesView";
import { ComingSoon } from "@/components/layout/TaskPage";

export default function Page() {
  const { "*": splat = "" } = useParams();
  const segments = splat.split("/").filter(Boolean);
  const primarySlug = segments[0]?.toLowerCase() ?? "electronics";

  if (
    primarySlug === "electronics" ||
    primarySlug === "exchange" ||
    primarySlug === "repair" ||
    primarySlug === "installation" ||
    primarySlug === "refurbished"
  ) {
    const tabMap: Record<string, "exchange" | "repair" | "installation" | "refurbished"> = {
      exchange: "exchange",
      repair: "repair",
      electronics: "repair",
      installation: "installation",
      refurbished: "refurbished",
    };
    return <ElectronicsServicesView initialTab={tabMap[primarySlug] || "repair"} />;
  }

  return <ComingSoon title="HyperMart Services" />;
}
