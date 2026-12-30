import React, { lazy, Suspense, useEffect, useState } from "react";
import { X, MapPin, ShieldCheck, AlertTriangle } from "lucide-react";
import { Field, inputCls } from "@/components/ui/primitives";
import { getPincodeArea, getCity } from "@/lib/catalog";

const AddressPinPicker = lazy(() =>
  import("@/components/maps/AddressPinPicker").then((m) => ({ default: m.AddressPinPicker }))
);

export interface AddressFormState {
  label: "Home" | "Work" | "Other";
  name: string;
  phone: string;
  line1: string;
  area: string;
  landmark: string;
  pincode: string;
  building: string;
  floor: string;
  lift: boolean;
  gate: string;
  doorstep: boolean;
  note: string;
  lat?: number | null;
  lng?: number | null;
}

interface AddressDrawerProps {
  open: boolean;
  onClose: () => void;
  form: AddressFormState;
  setForm: React.Dispatch<React.SetStateAction<AddressFormState>>;
  errors: Record<string, string>;
  cartCityId: string;
  cartCityName: string;
  onSave: () => void;
}

export function AddressDrawer({
  open,
  onClose,
  form,
  setForm,
  errors,
  cartCityId,
  cartCityName,
  onSave,
}: AddressDrawerProps) {
  const [showMap, setShowMap] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const pinReady = /^\d{6}$/.test(form.pincode);
  const pinArea = pinReady ? getPincodeArea(form.pincode) : null;
  const pinCityMismatch = Boolean(pinArea?.serviceable && pinArea.cityId !== cartCityId);

  return (
    <div
      className="fixed inset-0 z-[95] flex justify-end bg-black/45 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="address-drawer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-md flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-primary" />
            <h2 id="address-drawer-title" className="text-base font-black text-ink">
              Add delivery address
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close address drawer"
            className="grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-bg hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div>
            <span className="block text-xs font-bold text-ink mb-1.5">Address type</span>
            <div className="flex gap-2">
              {(["Home", "Work", "Other"] as const).map((lbl) => (
                <button
                  key={lbl}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, label: lbl }))}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-bold border transition cursor-pointer ${
                    form.label === lbl
                      ? "bg-primary text-white border-primary"
                      : "bg-white text-ink border-line hover:bg-bg"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <Field label="Recipient full name" error={errors.name}>
            <input
              type="text"
              className={inputCls}
              placeholder="e.g. Priya Raman"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            />
          </Field>

          <Field label="10-digit mobile number" error={errors.phone}>
            <input
              type="tel"
              inputMode="numeric"
              maxLength={10}
              className={inputCls}
              placeholder="98400 00001"
              value={form.phone}
              onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value.replace(/\D/g, "").slice(0, 10) }))}
            />
          </Field>

          <Field label="House / Flat / Building" error={errors.line1}>
            <input
              type="text"
              className={inputCls}
              placeholder="Flat 4B, Green Acres"
              value={form.line1}
              onChange={(e) => setForm((f) => ({ ...f, line1: e.target.value }))}
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Area / Street" error={errors.area}>
              <input
                type="text"
                className={inputCls}
                placeholder="Peelamedu"
                value={form.area}
                onChange={(e) => setForm((f) => ({ ...f, area: e.target.value }))}
              />
            </Field>

            <Field label="Pincode" error={errors.pincode}>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                className={inputCls}
                placeholder="641004"
                value={form.pincode}
                onChange={(e) => setForm((f) => ({ ...f, pincode: e.target.value.replace(/\D/g, "").slice(0, 6) }))}
              />
            </Field>
          </div>

          <Field label="City">
            <input type="text" readOnly className={`${inputCls} bg-bg/60 text-muted`} value={cartCityName} />
          </Field>

          {pinReady && pinArea && (
            <div
              className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs font-semibold ${
                !pinArea.serviceable || pinCityMismatch
                  ? "border-red-200 bg-red-50 text-red-700"
                  : "border-emerald-200 bg-emerald-50 text-emerald-800"
              }`}
            >
              {!pinArea.serviceable || pinCityMismatch ? (
                <>
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>
                    {!pinArea.serviceable
                      ? `We don't deliver to ${form.pincode} yet.`
                      : `This pincode is in ${getCity(pinArea.cityId)?.name}. Change your header city or use a ${cartCityName} pincode.`}
                  </span>
                </>
              ) : (
                <>
                  <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>
                    Serviceable ({pinArea.area}) · {pinArea.codAvailable ? "COD & Online eligible" : "Online payment only"}
                  </span>
                </>
              )}
            </div>
          )}

          <Field label="Landmark (optional)">
            <input
              type="text"
              className={inputCls}
              placeholder="Near PSG Tech"
              value={form.landmark}
              onChange={(e) => setForm((f) => ({ ...f, landmark: e.target.value }))}
            />
          </Field>

          <div className="space-y-2 pt-1">
            <button
              type="button"
              onClick={() => setShowMap((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-primary hover:underline min-h-[44px]"
            >
              <MapPin className="h-3.5 w-3.5" />
              {showMap ? "Hide delivery pin map" : "Pin exact delivery location on map (optional)"}
            </button>
            {showMap && (
              <Suspense fallback={<div className="h-44 w-full rounded-xl bg-bg animate-pulse" />}>
                <AddressPinPicker
                  lat={form.lat ?? null}
                  lng={form.lng ?? null}
                  onChange={(lat, lng) => setForm((f) => ({ ...f, lat, lng }))}
                />
              </Suspense>
            )}
          </div>
        </div>

        <div className="border-t border-line p-4 flex gap-3 bg-white">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-line px-4 py-2.5 text-xs font-bold text-ink hover:bg-bg"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onSave}
            className="flex-1 rounded-xl bg-primary py-2.5 text-xs font-extrabold text-white shadow-sm hover:bg-primary-dark cursor-pointer"
          >
            Save &amp; use address
          </button>
        </div>
      </div>
    </div>
  );
}
