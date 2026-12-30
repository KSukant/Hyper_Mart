import { CheckCircle2, CircleDashed } from "lucide-react";
import type { ProvenanceData } from "@/lib/api/genuineProof";

interface ProvenanceTimelineProps {
  data: ProvenanceData;
  title?: string;
}

export function ProvenanceTimeline({ data, title = "Where it came from" }: ProvenanceTimelineProps) {
  return (
    <div className="rounded-2xl border border-line bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-extrabold text-ink">{title}</h3>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
          {data.batchNo && (
            <span className="rounded-full bg-bg px-2.5 py-0.5 text-ink">
              Batch {data.batchNo}
            </span>
          )}
          {data.expiryDate && (
            <span className="rounded-full bg-bg px-2.5 py-0.5 text-muted">
              Exp {data.expiryDate.slice(0, 7)}
            </span>
          )}
          {data.sealCode && (
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-mono text-emerald-800">
              Seal {data.sealCode}
            </span>
          )}
        </div>
      </div>

      <ol className="mt-3 space-y-3">
        {data.steps.map((step, idx) => (
          <li key={step.key} className="relative flex gap-3">
            {idx < data.steps.length - 1 && (
              <span
                aria-hidden="true"
                className="absolute left-[11px] top-6 h-[calc(100%-6px)] w-px bg-line"
              />
            )}
            <div className="relative z-10 mt-0.5 shrink-0">
              {step.missing ? (
                <CircleDashed className="h-5 w-5 text-muted" />
              ) : (
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              )}
            </div>
            <div className="min-w-0 flex-1 pb-1">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-xs font-bold text-ink">{step.title}</span>
                <span className="rounded-full bg-bg px-2 py-0.5 text-[10px] font-semibold text-muted">
                  {step.sourceLabel}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-muted">{step.detail}</p>
              {step.date && (
                <p className="mt-0.5 text-[10px] text-muted/80">
                  {new Date(step.date).toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </p>
              )}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
