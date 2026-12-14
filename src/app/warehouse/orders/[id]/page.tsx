"use client";
import { useParams } from "next/navigation";
import { WarehouseManagerShell } from "@/components/warehouse/WarehouseManagerShell";
import { OrderDetail } from "@/components/hub/OrderDetail";

function Detail() {
  const { id } = useParams<{ id: string }>();
  return <OrderDetail id={id} backHref="/warehouse/fulfilment" backLabel="Fulfilment board" />;
}

export default function WarehouseOrderPage() {
  return <WarehouseManagerShell title="Order"><Detail /></WarehouseManagerShell>;
}
