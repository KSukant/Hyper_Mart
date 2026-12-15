import { useParams } from "react-router";
import { ComingSoon } from "@/components/layout/TaskPage";

const T: Record<string, string> = {
  grievance: "Grievance officer",
  privacy: "Privacy policy",
  returns: "Return policy",
  terms: "Terms of use",
};

export default function Page() {
  const { "*": splat = "" } = useParams();
  const primary = splat.split("/").filter(Boolean)[0] ?? "";
  return <ComingSoon title={T[primary] ?? "Legal"} />;
}
