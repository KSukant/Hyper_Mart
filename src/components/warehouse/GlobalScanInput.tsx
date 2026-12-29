import { useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, ScanBarcode, Volume2, VolumeX, XCircle } from "lucide-react";

interface GlobalScanInputProps {
  onScan: (code: string) => void | Promise<boolean | void>;
  placeholder?: string;
}

function playBeep(ok: boolean) {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = ok ? "sine" : "sawtooth";
    osc.frequency.value = ok ? 880 : 220;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (ok ? 0.1 : 0.2));
  } catch {
    // Ignore audio context restrictions
  }
}

export function GlobalScanInput({
  onScan,
  placeholder = "Ready for barcode scanner (or type code + Enter)",
}: GlobalScanInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [muted, setMuted] = useState(false);
  const [feedback, setFeedback] = useState<"ok" | "err" | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);

  useEffect(() => {
    const refocus = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"].includes(target.tagName)) {
        return;
      }
      inputRef.current?.focus();
    };
    window.addEventListener("click", refocus);
    return () => window.removeEventListener("click", refocus);
  }, []);

  const handleSubmit = async (raw: string) => {
    const code = raw.trim();
    if (!code) return;
    setValue("");
    try {
      const res = await onScan(code);
      const ok = res !== false;
      setFeedback(ok ? "ok" : "err");
      if (!muted) playBeep(ok);
    } catch {
      setFeedback("err");
      if (!muted) playBeep(false);
    }
    setTimeout(() => setFeedback(null), 900);
    inputRef.current?.focus();
  };

  return (
    <div
      className={`flex flex-wrap items-center gap-2 rounded-2xl border px-3 py-2 transition-all ${
        feedback === "ok"
          ? "border-[#0B5132] bg-[#E8F5EE]"
          : feedback === "err"
            ? "border-[#B42318] bg-[#FEF3F2]"
            : "border-[#D0D5DD] bg-white"
      }`}
    >
      <ScanBarcode className="h-5 w-5 shrink-0 text-[#0B5132]" aria-hidden="true" />
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void handleSubmit(value);
          }
        }}
        aria-label="Barcode scanner input"
        placeholder={placeholder}
        className="min-w-[200px] flex-1 bg-transparent text-sm font-medium text-[#101828] outline-none placeholder:text-[#667085]"
      />
      {feedback === "ok" && (
        <span className="inline-flex items-center gap-1 text-xs font-bold text-[#0B5132]">
          <CheckCircle2 className="h-4 w-4" /> Scanned
        </span>
      )}
      {feedback === "err" && (
        <span className="inline-flex items-center gap-1 text-xs font-bold text-[#B42318]">
          <XCircle className="h-4 w-4" /> Invalid
        </span>
      )}
      <button
        type="button"
        onClick={() => setCameraOpen((v) => !v)}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#D0D5DD] px-3 text-xs font-semibold text-[#344054] hover:bg-[#F9FAFB]"
      >
        <Camera className="h-4 w-4" /> Camera
      </button>
      <button
        type="button"
        onClick={() => setMuted((m) => !m)}
        aria-label={muted ? "Unmute scanner sound" : "Mute scanner sound"}
        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[#D0D5DD] text-[#344054] hover:bg-[#F9FAFB]"
      >
        {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
      </button>
      {cameraOpen && (
        <div className="w-full rounded-xl bg-[#F2F4F7] p-3 text-xs text-[#475467]">
          Point device camera at the SKU or bin barcode, or enter the code above and press Enter.
        </div>
      )}
    </div>
  );
}
