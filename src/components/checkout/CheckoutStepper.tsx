import React from "react";
import { MapPin, Truck, ClipboardCheck, CreditCard, CheckCircle2, Check, Pencil } from "lucide-react";
import { cn } from "@/lib/cn";

export interface CheckoutStepMeta {
  k: string;
  l: string;
  stepNum: number;
}

const STEP_ICONS = [MapPin, Truck, ClipboardCheck, CreditCard, CheckCircle2] as const;

interface CompletedSummary {
  step: number;
  label: string;
  text: string;
}

interface CheckoutStepperProps {
  steps: readonly CheckoutStepMeta[];
  currentStep: number;
  canEnterStep: (idx: number) => boolean;
  onSelectStep: (idx: number) => void;
  completedSummaries?: CompletedSummary[];
}

export function CheckoutStepper({
  steps,
  currentStep,
  canEnterStep,
  onSelectStep,
  completedSummaries = [],
}: CheckoutStepperProps) {
  return (
    <div className="mb-6 space-y-3">
      {/* Mobile compact stepper */}
      <div className="sm:hidden rounded-2xl bg-white p-3.5 border border-line shadow-2xs">
        <div className="flex items-center justify-between text-xs mb-2">
          <span className="font-extrabold text-ink">
            Step {currentStep + 1} of {steps.length}: {steps[currentStep]?.l}
          </span>
          <span className="font-mono text-muted text-[11px]">
            {Math.round(((currentStep + 1) / steps.length) * 100)}%
          </span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-neutral-100">
          <div
            className="h-full bg-primary transition-all duration-300"
            style={{ width: `${((currentStep + 1) / steps.length) * 100}%` }}
          />
        </div>
      </div>

      {/* Desktop / Tablet icon stepper with progress line */}
      <nav aria-label="Checkout progress" className="hidden sm:block rounded-2xl border border-line bg-white px-6 py-4 shadow-2xs">
        <ol className="flex items-center justify-between gap-2">
          {steps.map((s, i) => {
            const Icon = STEP_ICONS[i] ?? CheckCircle2;
            const done = i < currentStep;
            const active = i === currentStep;
            const allowed = i <= currentStep || canEnterStep(i);
            return (
              <li key={s.k} className="flex flex-1 items-center gap-2 last:flex-none">
                <button
                  type="button"
                  disabled={!allowed}
                  onClick={() => onSelectStep(i)}
                  className={cn(
                    "group flex items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition",
                    allowed ? "cursor-pointer hover:bg-bg" : "cursor-not-allowed opacity-50"
                  )}
                >
                  <span
                    className={cn(
                      "grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-black transition",
                      done
                        ? "bg-emerald-600 text-white"
                        : active
                        ? "bg-primary text-white ring-4 ring-primary/15"
                        : "bg-neutral-100 text-muted"
                    )}
                  >
                    {done ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-muted">
                      Step {s.stepNum}
                    </span>
                    <span
                      className={cn(
                        "block text-xs font-extrabold whitespace-nowrap",
                        active ? "text-primary" : done ? "text-ink" : "text-muted"
                      )}
                    >
                      {s.l}
                    </span>
                  </span>
                </button>
                {i < steps.length - 1 && (
                  <div
                    aria-hidden
                    className={cn(
                      "h-0.5 flex-1 rounded-full transition-colors",
                      i < currentStep ? "bg-emerald-500" : "bg-line"
                    )}
                  />
                )}
              </li>
            );
          })}
        </ol>
      </nav>

      {/* Completed step summary chips with Edit links */}
      {completedSummaries.length > 0 && currentStep < 4 && (
        <div className="flex flex-wrap gap-2">
          {completedSummaries.map((item) => (
            <div
              key={item.step}
              className="flex items-center gap-2 rounded-xl border border-line bg-white/90 px-3 py-1.5 text-xs shadow-2xs"
            >
              <Check className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
              <span className="font-bold text-muted">{item.label}:</span>
              <span className="font-semibold text-ink max-w-[260px] truncate">{item.text}</span>
              <button
                type="button"
                onClick={() => onSelectStep(item.step)}
                className="ml-1 inline-flex items-center gap-1 font-bold text-primary hover:underline cursor-pointer"
              >
                <Pencil className="h-3 w-3" />
                Edit
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
