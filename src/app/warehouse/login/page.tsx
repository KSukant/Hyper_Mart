import { redirect } from "next/navigation";

/** Old warehouse role-login hub. All five warehouse roles now share /login/warehouse. */
export default function WarehouseLoginRedirect() {
  redirect("/login/warehouse");
}
