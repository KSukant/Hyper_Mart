import { Navigate, useSearchParams } from "react-router";

export default function PickerTasksRedirect() {
  const [params] = useSearchParams();
  const id = params.get("orderId") ?? params.get("taskId");
  return <Navigate to={id ? `/warehouse/worker/picker/active?orderId=${encodeURIComponent(id)}` : "/warehouse/worker/picker/new"} replace />;
}
