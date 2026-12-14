"use client";
import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { btn, Field, inputCls, LinkButton, toast } from "@/components/ui/primitives";

const DEPARTMENTS = ["Food & groceries", "Fashion", "Beauty", "Electronics"] as const;

export function BulkEnquiryForm() {
  const [form, setForm] = useState({ name: "", company: "", phone: "", gstin: "", department: DEPARTMENTS[0] as string, details: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sent, setSent] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!form.name.trim()) next.name = "Enter your name.";
    if (!form.company.trim()) next.company = "Enter your company or organisation.";
    if (!/^[6-9]\d{9}$/.test(form.phone.replace(/\D/g, "").slice(-10))) next.phone = "Enter a valid 10-digit mobile number.";
    if (form.gstin && !/^[0-9A-Z]{15}$/i.test(form.gstin.trim())) next.gstin = "A GSTIN has 15 letters and numbers.";
    if (form.details.trim().length < 10) next.details = "Tell us the items and quantities you need.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setSent(true);
    toast("Enquiry sent (demo). Our business team will call you.");
  };

  if (sent) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-4xl bg-white p-8 text-center shadow-card">
        <CheckCircle2 className="h-10 w-10 text-primary" />
        <h2 className="text-2xl font-extrabold">Thanks, {form.name.split(" ")[0]}</h2>
        <p className="max-w-md text-sm text-muted">We’ll call {form.phone} within one working day with a quote for {form.company}.</p>
        <LinkButton href="/shop">Back to shopping</LinkButton>
      </div>
    );
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4 rounded-4xl bg-white p-6 shadow-card sm:grid-cols-2 sm:p-8">
      <Field label="Your name" error={errors.name}><input className={inputCls} value={form.name} onChange={set("name")} autoComplete="name" /></Field>
      <Field label="Company or organisation" error={errors.company}><input className={inputCls} value={form.company} onChange={set("company")} autoComplete="organization" /></Field>
      <Field label="Mobile number" error={errors.phone}><input className={inputCls} value={form.phone} onChange={set("phone")} inputMode="numeric" autoComplete="tel" /></Field>
      <Field label="GSTIN (optional)" error={errors.gstin}><input className={inputCls} value={form.gstin} onChange={set("gstin")} /></Field>
      <Field label="Department">
        <select className={inputCls} value={form.department} onChange={set("department")}>
          {DEPARTMENTS.map((d) => <option key={d}>{d}</option>)}
        </select>
      </Field>
      <div className="sm:col-span-2">
        <Field label="Items and quantities" error={errors.details}>
          <textarea className={`${inputCls} h-28 py-2`} value={form.details} onChange={set("details")} placeholder="e.g. 40 × 1 L toned milk every weekday for our office canteen" />
        </Field>
      </div>
      <button type="submit" className={btn("primary", "lg", "sm:col-span-2")}>Send enquiry</button>
    </form>
  );
}
