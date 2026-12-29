import { useEffect, useState } from "react";
import { CheckCircle2, Star, Wrench } from "lucide-react";
import {
  listMyInstallationsApi,
  rateInstallationApi,
  type InstallationRequestItem,
} from "@/lib/api/installations";
import { toast } from "@/components/ui/primitives";

export function OrderInstallationsCard({ orderCode }: { orderCode: string }) {
  const [items, setItems] = useState<InstallationRequestItem[]>([]);
  const [ratingVal, setRatingVal] = useState(5);
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    void listMyInstallationsApi().then((r) => {
      if (r.ok) {
        setItems(r.data.items.filter((i) => i.orderCode === orderCode));
      }
    });
  }, [orderCode]);

  if (items.length === 0) return null;

  return (
    <section className="rounded-2xl border border-[#E1E8E3] bg-white p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-base font-extrabold text-[#073922]">
          <Wrench className="h-5 w-5 text-[#087A4A]" /> Brand Installation Tracker
        </h3>
        <span className="rounded-full bg-[#ECFDF3] px-3 py-1 text-xs font-bold text-[#065F46]">
          Included Free
        </span>
      </div>

      {items.map((inst) => (
        <div key={inst.requestCode} className="rounded-xl border border-[#E1E8E3] bg-[#F9FAFB] p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-extrabold text-[#073922]">{inst.productName}</p>
              <p className="text-xs text-[#475467]">
                {inst.requestCode} · {inst.brandName}
                {inst.brandTicketNo ? ` · Ticket #${inst.brandTicketNo}` : ""}
              </p>
            </div>
            <span className="rounded-full bg-[#073922] px-3 py-1 text-xs font-bold capitalize text-white">
              {inst.status.replace(/_/g, " ")}
            </span>
          </div>

          {inst.technicianName && (
            <p className="text-xs text-[#344054]">
              Technician: <strong>{inst.technicianName}</strong>
              {inst.technicianPhone ? ` (${inst.technicianPhone})` : ""}
            </p>
          )}

          {inst.status === "completed" && !inst.customerRating && (
            <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-[#E1E8E3] pt-3">
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-label={`Rate ${n} stars`}
                    onClick={() => setRatingVal(n)}
                    className={`p-1 ${ratingVal >= n ? "text-[#F59E0B]" : "text-[#D0D5DD]"}`}
                  >
                    <Star className="h-4 w-4 fill-current" />
                  </button>
                ))}
              </div>
              <input
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder="Optional feedback"
                className="min-h-[36px] flex-1 rounded-lg border border-[#D0D5DD] bg-white px-2.5 text-xs"
              />
              <button
                type="button"
                onClick={async () => {
                  const res = await rateInstallationApi(inst.requestCode, ratingVal, feedback);
                  if (res.ok) {
                    toast("Thank you for rating the installation!");
                    setItems((prev) =>
                      prev.map((x) => (x.requestCode === inst.requestCode ? res.data : x))
                    );
                  } else {
                    toast(res.error.message);
                  }
                }}
                className="min-h-[36px] rounded-lg bg-[#073922] px-3 text-xs font-bold text-white"
              >
                Submit Rating
              </button>
            </div>
          )}

          {inst.customerRating && (
            <p className="inline-flex items-center gap-1 text-xs font-bold text-[#065F46]">
              <CheckCircle2 className="h-4 w-4" /> Rated {inst.customerRating}/5
            </p>
          )}
        </div>
      ))}
    </section>
  );
}
