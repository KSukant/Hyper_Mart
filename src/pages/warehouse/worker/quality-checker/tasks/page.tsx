import { Navigate, useSearchParams } from "react-router";

export default function QcTasksRedirect() {
  const [params] = useSearchParams();
  const id = params.get("orderId") ?? params.get("taskId");
  return <Navigate to={id ? `/warehouse/worker/quality-checker/active?orderId=${encodeURIComponent(id)}` : "/warehouse/worker/quality-checker/queue"} replace />;
}
