import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { TaskPage } from "@/components/layout/TaskPage";
import type { InfoPage } from "@/lib/infoPages";

/** One layout for every help and legal page. */
export function InfoPageView({ page, section }: { page: InfoPage; section: { label: string; href: string } }) {
  return (
    <TaskPage wide={false} crumbs={[{ label: "Home", href: "/shop" }, section, { label: page.title }]}>
      <div className="mb-6 rounded-4xl bg-primary p-7 text-white shadow-pop sm:p-8">
        <h1 className="text-3xl font-extrabold">{page.title}</h1>
        <p className="mt-1 text-white/75">{page.intro}</p>
      </div>
      <div className="space-y-4">
        {page.sections.map((s) => (
          <section key={s.heading} className="rounded-3xl bg-white p-5 shadow-card sm:p-6">
            <h2 className="mb-2 text-lg font-extrabold">{s.heading}</h2>
            {s.paragraphs?.map((p) => <p key={p} className="mb-2 text-sm text-muted last:mb-0">{p}</p>)}
            {s.bullets && (
              <ul className="space-y-1.5 text-sm">
                {s.bullets.map((b) => (
                  <li key={b} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><span>{b}</span></li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
      {page.related?.length ? (
        <div className="mt-6 flex flex-wrap gap-2">
          {page.related.map((r) => (
            <Link key={r.href} href={r.href} className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-semibold shadow-card hover:text-primary">
              {r.label} <ArrowRight className="h-4 w-4" />
            </Link>
          ))}
        </div>
      ) : null}
    </TaskPage>
  );
}
