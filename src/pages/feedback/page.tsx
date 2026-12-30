import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Camera, CheckCircle2, Sparkles } from "lucide-react";
import {
  getPendingFeedbackApi,
  submitFeedbackBatchApi,
  uploadFeedbackPhotoApi,
  type PendingFeedbackItem,
} from "@/lib/api/batch4";
import { useAuth } from "@/store";
import { cn } from "@/lib/cn";

type DraftMap = Record<string, { tags: Record<string, unknown>; photoKey?: string | null }>;

export default function FeedbackPage() {
  const customer = useAuth((s) => s.customer);
  const [params] = useSearchParams();
  const orderCode = params.get("order") || undefined;

  const [items, setItems] = useState<PendingFeedbackItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<DraftMap>({});
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [doneCount, setDoneCount] = useState<number | null>(null);
  const [helpedCount, setHelpedCount] = useState<number>(1240);

  useEffect(() => {
    if (!customer) {
      setLoading(false);
      return;
    }
    setLoading(true);
    getPendingFeedbackApi(orderCode).then((res) => {
      setLoading(false);
      if (res.ok) {
        setItems(res.data.items);
        setHelpedCount(res.data.helpedCount);
      } else {
        setErr("Could not load delivered items right now.");
      }
    });
  }, [customer, orderCode]);

  const setTag = (itemId: string, key: string, value: unknown) => {
    setDrafts((prev) => ({
      ...prev,
      [itemId]: {
        ...prev[itemId],
        tags: { ...(prev[itemId]?.tags || {}), [key]: value },
      },
    }));
  };

  const toggleReason = (itemId: string, reason: string) => {
    const cur = ((drafts[itemId]?.tags?.reasons as string[] | undefined) || []).slice();
    const next = cur.includes(reason) ? cur.filter((r) => r !== reason) : [...cur, reason];
    setTag(itemId, "reasons", next);
  };

  const handlePhoto = async (itemId: string, file: File | undefined) => {
    if (!file) return;
    const res = await uploadFeedbackPhotoApi(file);
    if (res.ok) {
      setDrafts((prev) => ({
        ...prev,
        [itemId]: {
          ...prev[itemId],
          tags: prev[itemId]?.tags || {},
          photoKey: res.data.objectKey,
        },
      }));
    } else {
      setErr(res.error.message || "Could not upload photo.");
    }
  };

  const readyEntries = Object.entries(drafts).filter(([, v]) => {
    const t = v.tags;
    return Boolean(t.fit || t.suited || t.freshness || t.matched_my_use);
  });

  const handleSubmit = async () => {
    if (readyEntries.length === 0) return;
    setSubmitting(true);
    setErr(null);
    const payload = readyEntries.map(([orderItemId, v]) => ({
      orderItemId,
      tags: v.tags,
      photoKey: v.photoKey,
    }));
    const res = await submitFeedbackBatchApi(payload);
    setSubmitting(false);
    if (res.ok) {
      setDoneCount(res.data.saved);
      setHelpedCount(res.data.helpedCount);
    } else {
      setErr(res.error.message || "Could not save feedback.");
    }
  };

  if (!customer) {
    return (
      <div className="mx-auto max-w-lg px-4 py-12 text-center">
        <h1 className="text-2xl font-extrabold text-ink">10-Second Feedback</h1>
        <p className="mt-2 text-sm text-muted">Sign in to share quick fit and quality feedback on your delivered items.</p>
        <Link
          to="/account"
          className="mt-5 inline-flex min-h-[44px] items-center rounded-xl bg-primary px-6 text-sm font-bold text-white"
        >
          Sign in
        </Link>
      </div>
    );
  }

  if (doneCount !== null) {
    return (
      <div className="mx-auto max-w-lg px-4 py-14 text-center">
        <div className="mx-auto mb-4 grid h-16 w-16 place-items-center rounded-full bg-primary-tint text-primary animate-bounce">
          <CheckCircle2 className="h-9 w-9" />
        </div>
        <h1 className="text-2xl font-extrabold text-ink">Thank you!</h1>
        <p className="mt-2 text-sm text-muted">
          Saved feedback for {doneCount} {doneCount === 1 ? "item" : "items"}. You helped{" "}
          <strong className="text-ink">{helpedCount.toLocaleString("en-IN")} shoppers</strong> like you.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Link
            to="/orders"
            className="inline-flex min-h-[44px] items-center rounded-xl border border-line bg-white px-5 text-sm font-bold text-ink"
          >
            Back to orders
          </Link>
          <Link
            to="/"
            className="inline-flex min-h-[44px] items-center rounded-xl bg-primary px-5 text-sm font-bold text-white"
          >
            Keep shopping
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 pb-28 space-y-5">
      <div className="flex items-center gap-2">
        <Sparkles className="h-5 w-5 text-primary" />
        <div>
          <h1 className="text-2xl font-extrabold text-ink">10-Second Feedback</h1>
          <p className="text-sm text-muted">
            Tap chips only — no typing required. Helps Coimbatore buyers with a profile like yours.
          </p>
        </div>
      </div>

      {loading && (
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div key={i} className="h-36 animate-pulse rounded-3xl bg-line/40" />
          ))}
        </div>
      )}

      {!loading && items.length === 0 && (
        <div className="rounded-3xl border border-line bg-white p-8 text-center">
          <p className="text-base font-bold text-ink">All caught up!</p>
          <p className="mt-1 text-sm text-muted">You have no delivered items awaiting feedback.</p>
          <Link
            to="/orders"
            className="mt-4 inline-flex min-h-[44px] items-center rounded-xl bg-primary px-5 text-sm font-bold text-white"
          >
            View my orders
          </Link>
        </div>
      )}

      {items.map((item) => {
        const d = drafts[item.orderItemId]?.tags || {};
        return (
          <div
            key={item.orderItemId}
            data-testid={`feedback-card-${item.orderItemId}`}
            className="rounded-3xl border border-line bg-white p-5 space-y-4"
          >
            <div className="flex items-center gap-3">
              {item.imageUrl ? (
                <img
                  src={item.imageUrl}
                  alt={item.name}
                  className="h-14 w-14 rounded-2xl object-cover border border-line"
                />
              ) : (
                <div className="h-14 w-14 rounded-2xl bg-bg border border-line" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-extrabold text-ink">{item.name}</p>
                <p className="text-xs text-muted">
                  {item.variantLabel} · Order {item.orderCode}
                </p>
              </div>
              <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-line px-3 text-xs font-bold text-ink hover:bg-bg">
                <Camera className="h-4 w-4" />
                <span>{drafts[item.orderItemId]?.photoKey ? "Photo added" : "Photo"}</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => handlePhoto(item.orderItemId, e.target.files?.[0])}
                />
              </label>
            </div>

            {item.domain === "fashion" && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["runs_small", "Runs small"],
                      ["true_to_size", "True to size"],
                      ["runs_large", "Runs large"],
                    ] as const
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTag(item.orderItemId, "fit", val)}
                      className={cn(
                        "min-h-[44px] rounded-xl px-4 text-sm font-semibold ring-1",
                        d.fit === val ? "bg-primary text-white ring-primary" : "bg-white text-ink ring-line"
                      )}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["matches", "Colour matches"],
                      ["lighter", "Lighter"],
                      ["darker", "Darker"],
                      ["different", "Different"],
                    ] as const
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTag(item.orderItemId, "colour", val)}
                      className={cn(
                        "min-h-[44px] rounded-xl px-3.5 text-xs font-bold ring-1",
                        d.colour === val ? "bg-ink text-white ring-ink" : "bg-bg text-ink ring-line"
                      )}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {item.domain === "beauty" && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["yes", "Suited me"],
                      ["neutral", "Okay"],
                      ["no", "Didn't suit me"],
                    ] as const
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setTag(item.orderItemId, "suited", val)}
                      className={cn(
                        "min-h-[44px] rounded-xl px-4 text-sm font-semibold ring-1",
                        d.suited === val ? "bg-primary text-white ring-primary" : "bg-white text-ink ring-line"
                      )}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["great_texture", "Great texture"],
                      ["visible_results", "Visible results"],
                      ["broke_out", "Broke out"],
                      ["too_oily", "Too oily"],
                      ["too_drying", "Too drying"],
                      ["irritation", "Irritation"],
                    ] as const
                  ).map(([val, lbl]) => {
                    const active = ((d.reasons as string[] | undefined) || []).includes(val);
                    return (
                      <button
                        key={val}
                        type="button"
                        onClick={() => toggleReason(item.orderItemId, val)}
                        className={cn(
                          "min-h-[44px] rounded-xl px-3 text-xs font-bold ring-1",
                          active ? "bg-beauty text-white ring-beauty" : "bg-bg text-ink ring-line"
                        )}
                      >
                        {lbl}
                      </button>
                    );
                  })}
                </div>
                <div className="space-y-1.5">
                  <p className="text-xs font-bold text-muted">Shade match (if applicable)</p>
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        ["perfect", "Perfect match"],
                        ["too_light", "Too light"],
                        ["too_dark", "Too dark"],
                        ["undertone_off", "Undertone off"],
                      ] as const
                    ).map(([val, lbl]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setTag(item.orderItemId, "shade_match", val)}
                        className={cn(
                          "min-h-[40px] rounded-xl px-3 text-xs font-semibold ring-1",
                          d.shade_match === val
                            ? "bg-[#17201B] text-white ring-[#17201B]"
                            : "bg-white text-ink ring-line"
                        )}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {item.domain === "food" && (
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["better", "Fresher than expected"],
                    ["as_promised", "As promised"],
                    ["worse", "Not fresh"],
                  ] as const
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setTag(item.orderItemId, "freshness", val)}
                    className={cn(
                      "min-h-[44px] rounded-xl px-4 text-sm font-semibold ring-1",
                      d.freshness === val ? "bg-primary text-white ring-primary" : "bg-white text-ink ring-line"
                    )}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            )}

            {item.domain === "electronics" && (
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    ["yes", "Matched my use"],
                    ["partly", "Partly"],
                    ["no", "Not ideal"],
                  ] as const
                ).map(([val, lbl]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setTag(item.orderItemId, "matched_my_use", val)}
                    className={cn(
                      "min-h-[44px] rounded-xl px-4 text-sm font-semibold ring-1",
                      d.matched_my_use === val ? "bg-primary text-white ring-primary" : "bg-white text-ink ring-line"
                    )}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}

      {err && <p className="text-sm font-semibold text-danger">{err}</p>}

      {items.length > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white/95 p-3 backdrop-blur">
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
            <span className="text-xs font-semibold text-muted">
              {readyEntries.length} of {items.length} rated
            </span>
            <button
              type="button"
              disabled={submitting || readyEntries.length === 0}
              onClick={handleSubmit}
              className="min-h-[44px] rounded-xl bg-primary px-7 text-sm font-extrabold text-white disabled:opacity-40"
            >
              {submitting ? "Saving..." : "Done"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
