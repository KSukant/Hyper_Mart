import { Navigate, useSearchParams } from "react-router";

export default function PackerTasksRedirect() {
  const [params] = useSearchParams();
  const id = params.get("orderId") ?? params.get("taskId");
  return <Navigate to={id ? `/warehouse/worker/packer/active?orderId=${encodeURIComponent(id)}` : "/warehouse/worker/packer/to-pack"} replace />;
}
