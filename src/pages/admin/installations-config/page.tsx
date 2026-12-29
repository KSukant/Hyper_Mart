import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ArrowLeft, Save } from "lucide-react";
import {
  adminListFitTemplatesApi,
  adminListInstallationTermsApi,
  adminUpsertInstallationTermsApi,
} from "@/lib/api/installations";
import { toast } from "@/components/ui/primitives";

export default function AdminInstallationsConfigPage() {
  const [terms, setTerms] = useState<
    Array<{
      categoryCode: string;
      brandName: string | null;
      includedText: string;
      extraChargesText: string;
      slaHours: number;
      version: number;
      active: boolean;
    }>
  >([]);
  const [templates, setTemplates] = useState<
    Array<{
      categoryCode: string;
      questions: Array<Record<string, unknown>>;
      version: number;
      active: boolean;
    }>
  >([]);

  useEffect(() => {
    void adminListInstallationTermsApi().then((r) => {
      if (r.ok) setTerms(r.data.terms);
    });
    void adminListFitTemplatesApi().then((r) => {
      if (r.ok) setTemplates(r.data.templates);
    });
  }, []);

  return (
    <div className="min-h-screen bg-[#F7FAF8] p-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <Link
          to="/support/installations"
          className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#087A4A] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" /> Back to Installation Desk
        </Link>
        <h1 className="text-2xl font-extrabold text-[#073922]">
          Installation Terms &amp; Fit-Check Templates
        </h1>

        <section className="space-y-4">
          <h2 className="text-lg font-extrabold text-[#073922]">Brand Installation Terms</h2>
          {terms.map((t, idx) => (
            <div key={t.categoryCode} className="rounded-2xl border border-[#E1E8E3] bg-white p-5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-extrabold text-[#073922]">
                  {t.categoryCode} (v{t.version})
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    const r = await adminUpsertInstallationTermsApi(t);
                    if (r.ok) toast(`Saved terms for ${t.categoryCode}`);
                    else toast(r.error.message);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#073922] px-4 text-xs font-bold text-white"
                >
                  <Save className="h-4 w-4" /> Save
                </button>
              </div>
              <textarea
                rows={2}
                value={t.includedText}
                onChange={(e) => {
                  const next = [...terms];
                  next[idx] = { ...t, includedText: e.target.value };
                  setTerms(next);
                }}
                className="w-full rounded-xl border border-[#D0D5DD] p-2.5 text-sm"
              />
              <textarea
                rows={2}
                value={t.extraChargesText}
                onChange={(e) => {
                  const next = [...terms];
                  next[idx] = { ...t, extraChargesText: e.target.value };
                  setTerms(next);
                }}
                className="w-full rounded-xl border border-[#D0D5DD] p-2.5 text-sm"
              />
            </div>
          ))}
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-extrabold text-[#073922]">Fit-Check Templates</h2>
          {templates.map((tmpl) => (
            <div key={tmpl.categoryCode} className="rounded-2xl border border-[#E1E8E3] bg-white p-4">
              <p className="font-bold text-[#073922]">
                {tmpl.categoryCode} · v{tmpl.version} ({tmpl.questions.length} questions)
              </p>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
