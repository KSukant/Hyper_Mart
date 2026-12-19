import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ChevronRight, HelpCircle, MessageSquarePlus } from "lucide-react";
import { TaskPage } from "@/components/layout/TaskPage";
import { btn, EmptyState, LinkButton } from "@/components/ui/primitives";
import { HELP_TOPICS, resolveHelpTopic } from "@/data/helpCenter";
import { DEFAULT_HELP_FACTS, fetchHelpFactsApi, type HelpFacts } from "@/lib/api/help";

export default function HelpTopicPage() {
  const { "*": splat = "" } = useParams();
  const primary = splat.split("/").filter(Boolean)[0] ?? "";
  const topic = resolveHelpTopic(primary);

  const [facts, setFacts] = useState<HelpFacts>(DEFAULT_HELP_FACTS);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    void fetchHelpFactsApi().then((res) => {
      if (!active) return;
      if (res.ok) setFacts(res.data);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  if (!topic) {
    return (
      <TaskPage crumbs={[{ label: "Home", href: "/" }, { label: "Help Center", href: "/help" }, { label: "Topic" }]}>
        <EmptyState
          icon={<HelpCircle className="h-7 w-7" />}
          title="Help topic not found"
          action={<LinkButton href="/help">Back to Help Center</LinkButton>}
        >
          <p className="text-sm text-muted">Choose a topic from the Help Center or raise a complaint.</p>
        </EmptyState>
      </TaskPage>
    );
  }

  const articles = topic.articles(facts);

  return (
    <TaskPage
      crumbs={[
        { label: "Home", href: "/" },
        { label: "Help Center", href: "/help" },
        { label: topic.title },
      ]}
    >
      <title>{topic.title} | Help Center | HyperMart</title>

      <div className="mb-6 rounded-3xl bg-primary p-6 sm:p-8 text-white shadow-card">
        <h1 className="text-2xl sm:text-3xl font-extrabold">{topic.title}</h1>
        <p className="mt-1 text-sm text-white/80">{topic.summary}</p>
      </div>

      {loading ? (
        <div className="space-y-3">
          {[0, 1].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-2xl bg-white" />
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          {articles.map((article, idx) => (
            <details
              key={article.id}
              open={idx === 0}
              className="group rounded-3xl border border-line/80 bg-white p-5 sm:p-6 shadow-card"
            >
              <summary className="cursor-pointer text-base font-extrabold text-ink flex items-center justify-between gap-4">
                <span>{article.question}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted transition group-open:rotate-90" />
              </summary>
              <p className="mt-3 text-sm text-muted leading-relaxed">{article.answer}</p>

              {article.steps && article.steps.length > 0 && (
                <ol className="mt-4 list-decimal space-y-1.5 pl-5 text-sm text-ink">
                  {article.steps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              )}

              {article.links && article.links.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {article.links.map((lnk) => (
                    <Link key={lnk.to + lnk.label} to={lnk.to} className={btn("secondary", "sm")}>
                      {lnk.label}
                    </Link>
                  ))}
                </div>
              )}
            </details>
          ))}
        </div>
      )}

      <div className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-3xl border border-line bg-white p-5 shadow-card">
        <div>
          <h2 className="text-base font-extrabold text-ink">Need help with a specific order?</h2>
          <p className="text-xs text-muted">
            Raise a complaint or browse other topics.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/help/complaint" className={btn("primary", "sm")}>
            <MessageSquarePlus className="h-4 w-4" />
            Raise a complaint
          </Link>
          <Link to="/help" className={btn("secondary", "sm")}>
            All topics ({HELP_TOPICS.length})
          </Link>
        </div>
      </div>
    </TaskPage>
  );
}
