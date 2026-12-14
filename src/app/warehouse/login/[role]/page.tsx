import { notFound } from "next/navigation";
import { WarehouseRoleLoginView } from "@/components/warehouse/WarehouseRoleLoginView";
import { WAREHOUSE_ROLE_SLUGS, type WarehouseLoginSlug } from "@/lib/warehouseAuth";

export function generateStaticParams() {
  return WAREHOUSE_ROLE_SLUGS.map((role) => ({ role }));
}

export const dynamicParams = false;

export default async function WarehouseRoleLoginPage({
  params,
}: {
  params: Promise<{ role: string }>;
}) {
  const { role } = await params;
  if (!WAREHOUSE_ROLE_SLUGS.includes(role as WarehouseLoginSlug)) {
    notFound();
  }
  return <WarehouseRoleLoginView roleSlug={role as WarehouseLoginSlug} />;
}

