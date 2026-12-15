import { redirect } from "next/navigation";

/** Old per-role warehouse login URL. All five warehouse roles now share /login/warehouse. */
export default function WarehouseRoleLoginRedirect() {
  redirect("/login/warehouse");
}
