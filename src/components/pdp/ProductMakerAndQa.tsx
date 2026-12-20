import { useEffect, useState } from "react";
import { MapPin, MessageCircleQuestion, Search, ShieldCheck, ThumbsUp, Send } from "lucide-react";
import {
  askProductQuestionApi,
  listProductQuestionsApi,
  markQuestionHelpfulApi,
  type MakerItem,
  type ProductQuestionItem,
} from "@/lib/api/batch4";
import { useAuth } from "@/store";
import { useSignInModal } from "@/store/signInModal";
import { toast } from "@/components/ui/primitives";

interface ProductMakerAndQaProps {
  slug: string;
  maker: MakerItem | null;
}

export function ProductMakerAndQa({ slug, maker }: ProductMakerAndQaProps) {
  const customer = useAuth((s) => s.customer);
  const openSignIn = useSignInModal((s) => s.openSignInModal);

  const [questions, setQuestions] = useState<ProductQuestionItem[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [newQuestion, setNewQuestion] = useState("");
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    let active = true;
    const handle = setTimeout(() => {
      void listProductQuestionsApi(slug, search).then((res) => {
        if (!active) return;
        setLoading(false);
        if (res.ok) setQuestions(res.data.items);
      });
    }, 180);
    return () => {
      active = false;
      clearTimeout(handle);
    };
  }, [slug, search]);

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customer) {
      openSignIn();
      return;
    }
    const q = newQuestion.trim();
    if (q.length < 5) {
      toast("Please enter at least 5 characters.");
      return;
    }
    setAsking(true);
    const res = await askProductQuestionApi(slug, q);
    setAsking(false);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    setNewQuestion("");
    setQuestions((prev) => [res.data, ...prev]);
    toast("Question submitted! Our team will answer shortly.");
  };

  const handleHelpful = async (qId: string) => {
    if (!customer) {
      openSignIn();
      return;
    }
    const res = await markQuestionHelpfulApi(slug, qId);
    if (!res.ok) {
      toast(res.error.message);
      return;
    }
    setQuestions((prev) => prev.map((item) => (item.id === qId ? res.data : item)));
  };

  return (
    <div className="space-y-6">
      {maker && (
        <section
          aria-label="Made by"
          className="rounded-3xl border border-line/80 bg-white p-6 shadow-xs space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-primary">Made by</p>
              <h3 className="text-lg font-extrabold text-ink">{maker.name}</h3>
              <p className="inline-flex items-center gap-1 text-xs text-muted mt-0.5">
                <MapPin className="h-3.5 w-3.5 text-primary" />
                {maker.location}
                {maker.foundedYear ? ` · Since ${maker.foundedYear}` : ""}
              </p>
            </div>
            {maker.certs.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {maker.certs.map((c) => (
                  <span
                    key={c}
                    className="inline-flex items-center gap-1 rounded-full bg-primary-tint px-2.5 py-1 text-[11px] font-bold text-primary"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" /> {c}
                  </span>
                ))}
              </div>
            )}
          </div>
          {maker.story && <p className="text-sm text-ink/85 leading-relaxed">{maker.story}</p>}
        </section>
      )}

      <section
        id="product-qa"
        aria-label="Questions and answers"
        className="rounded-3xl border border-line/80 bg-white p-6 shadow-xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <MessageCircleQuestion className="h-5 w-5 text-primary" />
            <h2 className="text-xl font-display font-black text-ink">Customer Questions &amp; Answers</h2>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="h-4 w-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search questions..."
              className="h-9 w-full rounded-xl border border-line bg-bg/50 pl-9 pr-3 text-xs text-ink focus:border-primary focus:outline-none"
            />
          </div>
        </div>

        <form onSubmit={handleAsk} className="flex flex-col sm:flex-row gap-2">
          <input
            value={newQuestion}
            onChange={(e) => setNewQuestion(e.target.value)}
            placeholder="Have a question about ingredients, sizing, or delivery? Ask here..."
            className="h-10 flex-1 rounded-xl border border-line bg-white px-3 text-sm text-ink focus:border-primary focus:outline-none"
          />
          <button
            type="submit"
            disabled={asking}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-bold text-white hover:bg-primary/90 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" /> {asking ? "Posting..." : "Ask question"}
          </button>
        </form>

        {loading ? (
          <p className="text-xs text-muted">Loading questions...</p>
        ) : questions.length === 0 ? (
          <p className="text-xs text-muted">
            {search.trim() ? "No matching questions found." : "No questions yet — be the first to ask."}
          </p>
        ) : (
          <ul className="divide-y divide-line/60">
            {questions.map((q) => (
              <li key={q.id} className="py-3 space-y-1.5">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-sm font-bold text-ink">Q: {q.question}</p>
                  <button
                    type="button"
                    onClick={() => void handleHelpful(q.id)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line px-2 py-1 text-[11px] font-semibold text-muted hover:text-ink"
                  >
                    <ThumbsUp className="h-3 w-3" /> {q.helpfulCount}
                  </button>
                </div>
                {q.answer ? (
                  <p className="text-sm text-ink/85 pl-3 border-l-2 border-primary/40">
                    <span className="font-bold text-primary">A:</span> {q.answer}
                  </p>
                ) : (
                  <p className="text-xs italic text-muted pl-3">Awaiting team answer</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
