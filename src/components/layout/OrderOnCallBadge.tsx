import { useEffect, useState } from "react";
import { PhoneCall } from "lucide-react";
import { getPublicPhoneOrderInfoApi, type PublicPhoneOrderInfo } from "@/lib/api/phoneOrders";
import { cn } from "@/lib/cn";

let cachedInfo: PublicPhoneOrderInfo | null = null;
let inflight: Promise<PublicPhoneOrderInfo | null> | null = null;

async function fetchCachedInfo(): Promise<PublicPhoneOrderInfo | null> {
  if (cachedInfo) return cachedInfo;
  if (!inflight) {
    inflight = getPublicPhoneOrderInfoApi()
      .then((res) => {
        if (res.ok) {
          cachedInfo = res.data;
          return res.data;
        }
        return null;
      })
      .catch(() => null);
  }
  return inflight;
}

export function OrderOnCallBadge({
  variant = "light",
  className,
}: {
  variant?: "light" | "dark" | "pill";
  className?: string;
}) {
  const [info, setInfo] = useState<PublicPhoneOrderInfo | null>(cachedInfo);

  useEffect(() => {
    let active = true;
    void fetchCachedInfo().then((data) => {
      if (active && data) setInfo(data);
    });
    return () => {
      active = false;
    };
  }, []);

  if (!info || !info.enabled || !info.number?.trim()) {
    return null;
  }

  const label = `Order on call: ${info.number}${info.hours ? ` · ${info.hours}` : ""}`;

  if (variant === "dark") {
    return (
      <a
        href={`tel:${info.number.replace(/\s+/g, "")}`}
        className={cn(
          "group flex items-center gap-3 text-white/90 transition hover:text-white",
          className
        )}
      >
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#085A2E] text-[#B8F34A] border border-[#B8F34A]/30 group-hover:bg-[#B8F34A] group-hover:text-[#085A2E] transition-colors shadow-xs">
          <PhoneCall className="h-3.5 w-3.5" />
        </span>
        <div>
          <span className="block text-[10px] uppercase font-bold text-white/60 tracking-wider">
            Order on call
          </span>
          <span className="font-bold text-white group-hover:text-[#B8F34A] transition-colors text-xs">
            {info.number} {info.hours ? `· ${info.hours}` : ""}
          </span>
        </div>
      </a>
    );
  }

  return (
    <a
      href={`tel:${info.number.replace(/\s+/g, "")}`}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold transition",
        variant === "pill"
          ? "bg-[#EAF7EF] text-[#073922] border border-[#0B5132]/20 hover:bg-[#DDF2E5]"
          : "text-[#073922] hover:text-[#0B5132]",
        className
      )}
    >
      <PhoneCall className="h-3.5 w-3.5 text-[#0B5132] shrink-0" />
      <span>{label}</span>
    </a>
  );
}
