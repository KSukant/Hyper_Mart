import { useParams } from "react-router";
import { ComingSoon } from "@/components/layout/TaskPage";

const T: Record<string, string> = {
  contact: "Contact support",
  delivery: "Delivery help",
  invoice: "Invoices",
  returns: "Returns and refunds",
};

export default function Page() {
  const { "*": splat = "" } = useParams();
  const primary = splat.split("/").filter(Boolean)[0] ?? "";
  return <ComingSoon title={T[primary] ?? "Help"} />;
}
