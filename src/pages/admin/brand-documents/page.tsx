import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, FileCheck2, Plus, XCircle } from "lucide-react";
import {
  adminCreateBrandDocApi,
  adminListBrandDocsApi,
  adminRejectBrandDocApi,
  adminVerifyBrandDocApi,
  type BrandDocumentItem,
} from "@/lib/api/beautyReal";
import { toast } from "@/components/ui/primitives";

function isExpiringSoon(validUntil: string | null): boolean {
  if (!validUntil) return false;
  const diffDays = (new Date(validUntil).getTime() - Date.now()) / 86_400_000;
  return diffDays >= 0 && diffDays <= 30;
}

export default function AdminBrandDocumentsPage() {
  const [docs, setDocs] = useState<BrandDocumentItem[]>([]);
  const [brand, setBrand] = useState("");
  const [docType, setDocType] = useState("authorisation_letter");
  const [title, setTitle] = useState("");
  const [validFrom, setValidFrom] = useState("2026-01-01");
  const [validUntil, setValidUntil] = useState("2027-01-01");

  const load = useCallback(async () => {
    const r = await adminListBrandDocsApi();
    if (r.ok) setDocs(r.data.documents);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="min-h-screen bg-[#F7FAF8] p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="rounded-2xl border border-[#E1E8E3] bg-white p-5">
          <h1 className="flex items-center gap-2 text-2xl font-extrabold text-[#073922]">
            <FileCheck2 className="h-6 w-6 text-[#087A4A]" /> Brand Documents &amp; Authorisations
          </h1>
          <p className="text-sm text-[#475467]">
            Upload and verify brand authorisation letters, distributor invoices, and CDSCO licences.
          </p>
        </header>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await adminCreateBrandDocApi({
              brand,
              docType,
              title,
              fileKey: `brand-docs/${brand.toLowerCase().replace(/\s+/g, "-")}.pdf`,
              validFrom,
              validUntil: validUntil || null,
            });
            if (r.ok) {
              toast("Brand document uploaded (pending verification)");
              setBrand("");
              setTitle("");
              void load();
            } else {
              toast(r.error.message);
            }
          }}
          className="grid grid-cols-1 gap-3 rounded-2xl border border-[#E1E8E3] bg-white p-5 sm:grid-cols-6"
        >
          <input
            required
            placeholder="Brand (e.g. Lakme)"
            value={brand}
            onChange={(e) => setBrand(e.target.value)}
            className="min-h-[44px] rounded-xl border border-[#D0D5DD] px-3 text-sm"
          />
          <select
            value={docType}
            onChange={(e) => setDocType(e.target.value)}
            className="min-h-[44px] rounded-xl border border-[#D0D5DD] px-3 text-sm"
          >
            <option value="authorisation_letter">Authorisation letter</option>
            <option value="distributor_invoice">Distributor invoice</option>
            <option value="cdsco_import_licence">CDSCO import licence</option>
            <option value="manufacturing_licence">Manufacturing licence</option>
            <option value="test_report">Test report</option>
            <option value="certification">Certification</option>
          </select>
          <input
            required
            placeholder="Document title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="min-h-[44px] rounded-xl border border-[#D0D5DD] px-3 text-sm sm:col-span-2"
          />
          <input
            type="date"
            value={validUntil}
            onChange={(e) => setValidUntil(e.target.value)}
            className="min-h-[44px] rounded-xl border border-[#D0D5DD] px-3 text-sm"
          />
          <button
            type="submit"
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[#073922] px-4 text-sm font-bold text-white"
          >
            <Plus className="h-4 w-4" /> Upload
          </button>
        </form>

        <div className="space-y-3">
          {docs.map((d) => (
            <div
              key={d.id}
              className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#E1E8E3] bg-white p-5"
            >
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-extrabold text-[#073922]">
                    {d.brand} · {d.title}
                  </span>
                  <span className="rounded-full bg-[#F2F4F7] px-2.5 py-0.5 text-xs font-bold capitalize">
                    {d.status}
                  </span>
                  {d.status === "verified" && isExpiringSoon(d.validUntil) && (
                    <span className="rounded-full bg-[#FFFAEB] px-2.5 py-0.5 text-xs font-bold text-[#B54708]">
                      Expiring within 30d
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-[#475467]">
                  {d.docType.replace(/_/g, " ")} · Valid {d.validFrom} to {d.validUntil ?? "No expiry"}
                </p>
              </div>
              {d.status === "pending" && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const r = await adminVerifyBrandDocApi(d.id);
                      if (r.ok) {
                        toast("Document verified");
                        void load();
                      } else {
                        toast(r.error.message);
                      }
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-[#087A4A] px-3 text-xs font-bold text-white"
                  >
                    <CheckCircle2 className="h-4 w-4" /> Verify
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const r = await adminRejectBrandDocApi(d.id, "Incomplete document");
                      if (r.ok) {
                        toast("Document rejected");
                        void load();
                      } else {
                        toast(r.error.message);
                      }
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-[#FECDCA] px-3 text-xs font-bold text-[#B42318]"
                  >
                    <XCircle className="h-4 w-4" /> Reject
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
