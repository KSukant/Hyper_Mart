import { useParams } from "react-router";
import { ComingSoon } from "@/components/layout/TaskPage";

const T: Record<string, string> = {
  rewards: "HyperMart Rewards",
  subscriptions: "My subscriptions",
  "beauty-routine": "My beauty routine",
  orders: "Buy again",
  addresses: "Saved addresses",
  "fit-profile": "Fit profile",
  devices: "My devices",
};

export default function Page() {
  const { slug = "" } = useParams<{ slug: string }>();
  return <ComingSoon title={T[slug] ?? "My account"} />;
}
