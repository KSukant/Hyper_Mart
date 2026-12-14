import { ElectronicsServicesView } from "@/components/services/ElectronicsServicesView";
import { ComingSoon } from "@/components/layout/TaskPage";

export default async function Page({
  params,
}: {
  params: Promise<{ slug: string[] }>;
}) {
  const { slug } = await params;
  const primarySlug = slug[0]?.toLowerCase() ?? "electronics";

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
