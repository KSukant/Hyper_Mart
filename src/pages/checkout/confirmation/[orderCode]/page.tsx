import { useParams } from "react-router";
import { TaskPage } from "@/components/layout/TaskPage";
import { OrderConfirmationView } from "@/components/checkout/OrderConfirmationView";
import NotFound from "@/pages/not-found";

export default function OrderConfirmationPage() {
  const { orderCode = "" } = useParams<{ orderCode: string }>();
  if (!orderCode) return <NotFound />;
  return (
    <TaskPage crumbs={[{ label: "Checkout", href: "/checkout" }, { label: "Confirmation" }]}>
      <OrderConfirmationView orderCode={orderCode} />
    </TaskPage>
  );
}
