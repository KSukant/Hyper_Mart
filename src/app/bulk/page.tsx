import { BulkEnquiryForm } from "./BulkEnquiryForm";
import { TaskPage } from "@/components/layout/TaskPage";

export const metadata = { title: "Bulk and business orders" };

export default function Page() {
  return (
    <TaskPage wide={false} crumbs={[{ label: "Home", href: "/shop" }, { label: "Bulk and business orders" }]}>
      <div className="mb-6 rounded-4xl bg-primary p-7 text-white shadow-pop sm:p-8">
        <h1 className="text-3xl font-extrabold">Bulk & business orders</h1>
        <p className="mt-1 text-white/75">For offices, events, hostels and shops: one GST invoice, a fixed delivery slot and prices for large quantities.</p>
      </div>
      <BulkEnquiryForm />
    </TaskPage>
  );
}
