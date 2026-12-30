import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  Upload,
  X,
  Columns3,
  Download,
  Share2,
  RotateCcw,
  Sun,
  ShoppingBag,
  Sparkles,
  HelpCircle,
  Bell,
  ChevronDown,
  Search,
} from "lucide-react";
import {
  AMOUNT_LABELS,
  AREA_LABELS,
  LandmarkSmoother,
  TryOnLandmarker,
  TryOnRenderer,
  analyzeFaceLight,
  type AmountIndex,
  type LandmarkPoint,
  type LightReport,
  type LookSelection,
  type TryOnArea,
  type TryOnConfig,
  type TryOnSkuItem,
} from "./engine";
import { getTryOnCatalogApi, getTryOnConfigApi } from "@/lib/api/beautyTryon";
import { addCartItemApi } from "@/lib/api/cart";
import { joinWaitlistApi } from "@/lib/api/demand";
import { useCart } from "@/store";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";

export interface VirtualMirrorModalProps {
  open: boolean;
  onClose?: () => void;
  standalone?: boolean;
  initialSkuCode?: string;
  initialArea?: TryOnArea;
  onSelectSkuOnClose?: (skuCode: string, variantKey: string) => void;
  onUpdateCartSku?: (skuCode: string) => void;
}

const ALL_AREAS: TryOnArea[] = ["lips", "lip_liner", "cheeks", "eyelids", "face_base"];

export function VirtualMirrorModal({
  open,
  onClose,
  standalone = false,
  initialSkuCode,
  initialArea,
  onSelectSkuOnClose,
  onUpdateCartSku,
}: VirtualMirrorModalProps) {
  const [config, setConfig] = useState<TryOnConfig>({
    enabled: true,
    minLuma: 0.28,
    unevenLightPct: 40,
    selfieMaxMb: 8,
  });
  const [catalog, setCatalog] = useState<TryOnSkuItem[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);

  const [mode, setMode] = useState<"intro" | "live" | "selfie" | "denied">("intro");
  const [loadPct, setLoadPct] = useState(0);
  const [modelReady, setModelReady] = useState(false);
  const [fpsWarning, setFpsWarning] = useState(false);
  const [noFaceHint, setNoFaceHint] = useState(false);
  const [lightReport, setLightReport] = useState<LightReport>({
    luma: 0.5,
    unevenPct: 0,
    status: "ok",
    message: null,
  });

  const [activeArea, setActiveArea] = useState<TryOnArea>(initialArea ?? "lips");
  const [look, setLook] = useState<LookSelection>({});
  const [splitRatio, setSplitRatio] = useState(0.5);
  const [searchQ, setSearchQ] = useState("");
  const [familyFilter, setFamilyFilter] = useState("");
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const [compareOpen, setCompareOpen] = useState(false);
  const [compareShadesMode, setCompareShadesMode] = useState(false);
  const [frozenSource, setFrozenSource] = useState<HTMLCanvasElement | null>(null);
  const [frozenLandmarks, setFrozenLandmarks] = useState<LandmarkPoint[] | null>(null);

  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [addingLook, setAddingLook] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const selfieImgRef = useRef<HTMLImageElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const landmarkerRef = useRef<TryOnLandmarker | null>(null);
  const rendererRef = useRef<TryOnRenderer | null>(null);
  const smootherRef = useRef<LandmarkSmoother>(new LandmarkSmoother());
  const lastLandmarksRef = useRef<LandmarkPoint[] | null>(null);
  const selfieInputRef = useRef<HTMLInputElement | null>(null);
  const lastLightCheckRef = useRef(0);
  const dimSinceRef = useRef<number | null>(null);
  const lowFpsSinceRef = useRef<number | null>(null);
  const frameCountRef = useRef({ count: 0, start: 0 });
  const touchStartXRef = useRef<number | null>(null);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  // Load config + catalog when opened
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoadingCatalog(true);
    void Promise.all([
      getTryOnConfigApi(),
      getTryOnCatalogApi({ limit: 60 }),
    ]).then(([cfgRes, catRes]) => {
      if (!alive) return;
      if (cfgRes.ok) setConfig(cfgRes.data);
      if (catRes.ok) {
        const items = catRes.data.items;
        setCatalog(items);
        if (items.length > 0) {
          const initial =
            (initialSkuCode && items.find((x) => x.skuCode === initialSkuCode)) ||
            (initialArea && items.find((x) => x.area === initialArea)) ||
            items[0];
          if (initial) {
            setActiveArea(initial.area);
            setLook((prev) => ({
              ...prev,
              [initial.area]: { sku: initial, amountIdx: 1 },
            }));
          }
        }
      }
      setLoadingCatalog(false);
    });
    return () => {
      alive = false;
    };
  }, [open, initialSkuCode, initialArea]);

  // Stop camera on tab hide or unmount
  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }
    const onVis = () => {
      if (document.hidden) stopCamera();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      stopCamera();
      landmarkerRef.current?.dispose();
      landmarkerRef.current = null;
    };
  }, [open, stopCamera]);

  const areaSkus = useMemo(() => {
    return catalog.filter((sk) => {
      if (sk.area !== activeArea) return false;
      if (familyFilter && (sk.shadeFamily ?? "").toLowerCase() !== familyFilter.toLowerCase()) {
        return false;
      }
      if (
        searchQ.trim() &&
        !`${sk.productName} ${sk.brand} ${sk.shadeName}`.toLowerCase().includes(searchQ.trim().toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [catalog, activeArea, familyFilter, searchQ]);

  const currentLayer = look[activeArea] ?? null;
  const currentSku = currentLayer?.sku ?? areaSkus[0] ?? null;
  const currentAmountIdx: AmountIndex = currentLayer?.amountIdx ?? 1;

  const productShades = useMemo(() => {
    if (!currentSku) return areaSkus;
    const sameProd = areaSkus.filter((x) => x.productCode === currentSku.productCode);
    return sameProd.length > 0 ? sameProd : areaSkus;
  }, [areaSkus, currentSku]);

  const selectSku = useCallback((sku: TryOnSkuItem, amountIdx?: AmountIndex) => {
    setActiveArea(sku.area);
    setLook((prev) => ({
      ...prev,
      [sku.area]: {
        sku,
        amountIdx: amountIdx ?? prev[sku.area]?.amountIdx ?? 1,
      },
    }));
  }, []);

  const setAmount = useCallback(
    (idx: AmountIndex) => {
      if (!currentSku) return;
      setLook((prev) => ({
        ...prev,
        [activeArea]: { sku: currentSku, amountIdx: idx },
      }));
    },
    [activeArea, currentSku]
  );

  const stepShade = useCallback(
    (delta: number) => {
      if (productShades.length <= 1 || !currentSku) return;
      const curIdx = productShades.findIndex((s) => s.skuCode === currentSku.skuCode);
      const nextIdx = (curIdx + delta + productShades.length) % productShades.length;
      selectSku(productShades[nextIdx]);
      if (typeof navigator !== "undefined" && "vibrate" in navigator) {
        navigator.vibrate(10);
      }
    },
    [productShades, currentSku, selectSku]
  );

  // Live render loop
  useEffect(() => {
    if (!open || mode !== "live" || !modelReady) return;
    let active = true;
    if (!rendererRef.current) rendererRef.current = new TryOnRenderer();
    if (!sampleCanvasRef.current) sampleCanvasRef.current = document.createElement("canvas");
    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const tick = (now: number) => {
      if (!active) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const lm = landmarkerRef.current;
      const renderer = rendererRef.current;

      if (video && canvas && lm && renderer && video.readyState >= 2) {
        const vw = video.videoWidth || 640;
        const vh = video.videoHeight || 480;
        if (canvas.width !== vw || canvas.height !== vh) {
          canvas.width = vw;
          canvas.height = vh;
        }
        const raw = lm.detectVideo(video, now);
        const smoothed = raw ? smootherRef.current.smooth(raw, now) : null;
        lastLandmarksRef.current = smoothed;
        setNoFaceHint(!smoothed);

        renderer.render(canvas, video, smoothed, look, {
          mirrored: true,
          splitRatio,
          reducedMotion,
          timeMs: now,
        });

        // Light check every 500ms
        if (smoothed && now - lastLightCheckRef.current > 500) {
          lastLightCheckRef.current = now;
          const sc = sampleCanvasRef.current!;
          sc.width = 160;
          sc.height = 120;
          const sctx = sc.getContext("2d", { willReadFrequently: true });
          if (sctx) {
            sctx.drawImage(video, 0, 0, 160, 120);
            const rep = analyzeFaceLight(
              sctx,
              160,
              120,
              smoothed,
              config.minLuma,
              config.unevenLightPct
            );
            if (rep.status === "dim") {
              if (dimSinceRef.current === null) dimSinceRef.current = now;
              if (now - dimSinceRef.current > 1500) setLightReport(rep);
            } else {
              dimSinceRef.current = null;
              setLightReport(rep);
            }
          }
        }

        // FPS check
        const fc = frameCountRef.current;
        if (fc.start === 0) fc.start = now;
        fc.count++;
        if (now - fc.start >= 1000) {
          const fps = (fc.count * 1000) / (now - fc.start);
          if (fps < 12) {
            if (lowFpsSinceRef.current === null) lowFpsSinceRef.current = now;
            if (now - lowFpsSinceRef.current > 3000) setFpsWarning(true);
          } else {
            lowFpsSinceRef.current = null;
          }
          fc.count = 0;
          fc.start = now;
        }
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      active = false;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [open, mode, modelReady, look, splitRatio, config.minLuma, config.unevenLightPct]);

  // Selfie re-render whenever look or splitRatio changes
  useEffect(() => {
    if (!open || mode !== "selfie" || !modelReady) return;
    const img = selfieImgRef.current;
    const canvas = canvasRef.current;
    if (!img || !canvas) return;
    if (!rendererRef.current) rendererRef.current = new TryOnRenderer();
    const w = Math.min(960, img.naturalWidth || 640);
    const h = Math.round((w * (img.naturalHeight || 480)) / (img.naturalWidth || 640));
    canvas.width = w;
    canvas.height = h;
    rendererRef.current.render(canvas, img, lastLandmarksRef.current, look, {
      mirrored: false,
      splitRatio,
      reducedMotion: true,
    });
  }, [open, mode, modelReady, look, splitRatio]);

  const startCamera = async () => {
    setLoadPct(5);
    setModelReady(false);
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setMode("denied");
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setMode("live");
      if (!landmarkerRef.current) landmarkerRef.current = new TryOnLandmarker();
      await landmarkerRef.current.init("VIDEO", setLoadPct);
      setModelReady(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
    } catch {
      stopCamera();
      setMode("denied");
    }
  };

  const handleSelfieUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > config.selfieMaxMb * 1024 * 1024) {
      toast(`Photo must be under ${config.selfieMaxMb} MB`);
      return;
    }
    stopCamera();
    setMode("selfie");
    setModelReady(false);
    setLoadPct(10);
    if (!landmarkerRef.current) landmarkerRef.current = new TryOnLandmarker();
    await landmarkerRef.current.init("IMAGE", setLoadPct);

    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      selfieImgRef.current = img;
      const pts = landmarkerRef.current?.detectImage(img) ?? null;
      lastLandmarksRef.current = pts;
      setNoFaceHint(!pts);
      setModelReady(true);
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const openCompare = () => {
    const c = canvasRef.current;
    if (!c) return;
    const copy = document.createElement("canvas");
    copy.width = c.width;
    copy.height = c.height;
    const sourceEl = mode === "live" ? videoRef.current : selfieImgRef.current;
    if (sourceEl) {
      const ctx = copy.getContext("2d");
      if (ctx) {
        if (mode === "live") {
          ctx.translate(copy.width, 0);
          ctx.scale(-1, 1);
        }
        ctx.drawImage(sourceEl, 0, 0, copy.width, copy.height);
      }
    }
    setFrozenSource(copy);
    setFrozenLandmarks(
      mode === "live" && lastLandmarksRef.current
        ? lastLandmarksRef.current.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z }))
        : lastLandmarksRef.current
    );
    setCompareOpen(true);
  };

  const takeSnapshot = () => {
    const c = canvasRef.current;
    if (!c) return;
    const out = document.createElement("canvas");
    const stripH = 56;
    out.width = c.width;
    out.height = c.height + stripH;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(c, 0, 0);
    ctx.fillStyle = "#17201B";
    ctx.fillRect(0, c.height, out.width, stripH);
    ctx.fillStyle = "#FFFFFF";
    ctx.font = "bold 14px sans-serif";
    const itemsText = Object.values(look)
      .filter(Boolean)
      .map((l) => `${l!.sku.productName} (${l!.sku.shadeName})`)
      .join(" · ");
    ctx.fillText(itemsText || "HyperMart Virtual Mirror", 16, c.height + 24);
    ctx.fillStyle = "#E5B8C7";
    ctx.font = "12px sans-serif";
    ctx.fillText("HyperMart Virtual Mirror — processed privately on your device", 16, c.height + 44);
    setSnapshotUrl(out.toDataURL("image/jpeg", 0.92));
  };

  const handleClose = useCallback(() => {
    stopCamera();
    if (currentSku && onSelectSkuOnClose) {
      onSelectSkuOnClose(currentSku.skuCode, currentSku.variantKey);
    }
    onClose?.();
  }, [stopCamera, currentSku, onSelectSkuOnClose, onClose]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "Escape") {
        handleClose();
      } else if (e.key === "1") setAmount(0);
      else if (e.key === "2") setAmount(1);
      else if (e.key === "3") setAmount(2);
      else if (e.key.toLowerCase() === "c") {
        if (mode === "live" || mode === "selfie") openCompare();
      } else if (e.key.toLowerCase() === "s") {
        if (mode === "live" || mode === "selfie") takeSnapshot();
      } else if (e.key === "ArrowLeft") {
        if (activeArea === "face_base") setSplitRatio((v) => Math.max(0.1, v - 0.05));
        else stepShade(-1);
      } else if (e.key === "ArrowRight") {
        if (activeArea === "face_base") setSplitRatio((v) => Math.min(0.9, v + 0.05));
        else stepShade(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, mode, activeArea, handleClose, setAmount, stepShade]);

  const handleAddWholeLook = async () => {
    const layers = Object.values(look).filter((x): x is NonNullable<typeof x> => Boolean(x));
    if (layers.length === 0) return;
    setAddingLook(true);
    let added = 0;
    let totalPaise = 0;
    const oosNames: string[] = [];
    for (const l of layers) {
      if (!l.sku.inStock) {
        oosNames.push(l.sku.shadeName);
        continue;
      }
      const res = await addCartItemApi(l.sku.skuCode, 1);
      if (res.ok) {
        useCart.setState({ items: res.data });
        added++;
        totalPaise += l.sku.pricePaise;
      }
    }
    setAddingLook(false);
    if (added > 0) {
      toast(`${added} item${added === 1 ? "" : "s"} added · ₹${Math.round(totalPaise / 100).toLocaleString("en-IN")}`);
    }
    if (oosNames.length > 0) {
      toast(`${oosNames.join(", ")} is out of stock — tap Notify me`);
    }
  };

  if (!open) return null;

  const lookList = Object.values(look).filter((x): x is NonNullable<typeof x> => Boolean(x));
  const lookTotalRupees = Math.round(
    lookList.reduce((acc, l) => acc + l.sku.pricePaise, 0) / 100
  );

  return (
    <div
      className={cn(
        "flex flex-col bg-[#121614] text-white",
        standalone
          ? "min-h-screen"
          : "fixed inset-0 z-50"
      )}
      role="dialog"
      aria-label="HyperMart Virtual Mirror"
    >
      {/* Top Bar */}
      <header className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-[#121614]/90 backdrop-blur-sm">
        <div className="flex items-center gap-2.5">
          <Sparkles className="h-4 w-4 text-[#F3B7C9]" />
          <span className="text-sm font-extrabold">Virtual Mirror</span>
          {(mode === "live" || mode === "selfie") && (
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold",
                lightReport.status === "ok"
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-amber-500/20 text-amber-300"
              )}
            >
              <span
                className={cn(
                  "h-2 w-2 rounded-full",
                  lightReport.status === "ok" ? "bg-emerald-400" : "bg-amber-400"
                )}
              />
              {lightReport.status === "ok" ? "Good light" : "Check light"}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {(mode === "live" || mode === "selfie") && (
            <>
              <button
                type="button"
                onClick={openCompare}
                className="min-h-[40px] rounded-xl bg-white/10 hover:bg-white/20 px-3 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Columns3 className="h-3.5 w-3.5" /> Compare
              </button>
              <button
                type="button"
                onClick={takeSnapshot}
                className="min-h-[40px] rounded-xl bg-white/10 hover:bg-white/20 px-3 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Camera className="h-3.5 w-3.5" /> Snapshot
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setShortcutsOpen((v) => !v)}
            className="hidden sm:grid h-10 w-10 place-items-center rounded-xl bg-white/10 hover:bg-white/20"
            aria-label="Keyboard shortcuts"
          >
            <HelpCircle className="h-4 w-4" />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={handleClose}
              className="grid h-10 w-10 place-items-center rounded-xl bg-white/10 hover:bg-white/20"
              aria-label="Close Virtual Mirror"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>
      </header>

      {shortcutsOpen && (
        <div className="bg-[#1B221E] border-b border-white/10 px-4 py-2 text-[11px] text-white/80 flex flex-wrap gap-4">
          <span>← / → : Switch shades (or move foundation slider)</span>
          <span>1 / 2 / 3 : Amount</span>
          <span>C : Compare</span>
          <span>S : Snapshot</span>
          <span>Esc : Close</span>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col lg:flex-row overflow-hidden">
        {/* Stage */}
        <div className="relative flex-1 flex flex-col items-center justify-center p-2 sm:p-6 overflow-hidden">
          {mode === "intro" && (
            <div className="max-w-md w-full rounded-3xl bg-[#1A201D] border border-white/10 p-6 sm:p-8 text-center space-y-5">
              <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-[#9C2F55]/20 text-[#F3B7C9]">
                <Camera className="h-7 w-7" />
              </div>
              <div className="space-y-2">
                <h1 className="text-xl sm:text-2xl font-extrabold">
                  See it on you — privately.
                </h1>
                <p className="text-xs sm:text-sm text-white/75">
                  The camera runs only on your device. No photo or video leaves your phone.
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="min-h-[48px] flex-1 rounded-2xl bg-[#9C2F55] hover:bg-[#822446] text-white font-bold text-sm inline-flex items-center justify-center gap-2"
                >
                  <Camera className="h-4 w-4" /> Use camera
                </button>
                <button
                  type="button"
                  onClick={() => selfieInputRef.current?.click()}
                  className="min-h-[48px] flex-1 rounded-2xl bg-white/10 hover:bg-white/20 text-white font-bold text-sm inline-flex items-center justify-center gap-2"
                >
                  <Upload className="h-4 w-4" /> Upload a selfie
                </button>
              </div>
              <p className="text-[11px] text-white/60">
                How it works: facial landmarks are detected locally to preview shades across lips, cheeks, eyelids, and foundation.
              </p>
            </div>
          )}

          {mode === "denied" && (
            <div className="max-w-md w-full rounded-3xl bg-[#1A201D] border border-white/10 p-6 text-center space-y-4">
              <h2 className="text-lg font-extrabold">Camera access unavailable</h2>
              <p className="text-xs text-white/75 leading-relaxed">
                Allow camera permission in your browser settings (Chrome: lock icon → Site settings → Camera → Allow; Safari: Settings → Camera), or upload a front-facing selfie.
              </p>
              <button
                type="button"
                onClick={() => selfieInputRef.current?.click()}
                className="min-h-[48px] w-full rounded-2xl bg-[#9C2F55] hover:bg-[#822446] text-white font-bold text-sm inline-flex items-center justify-center gap-2"
              >
                <Upload className="h-4 w-4" /> Upload a selfie instead
              </button>
            </div>
          )}

          {(mode === "live" || mode === "selfie") && (
            <div
              className="relative w-full max-w-[960px] aspect-4/3 rounded-2xl overflow-hidden bg-black border border-white/10 flex items-center justify-center"
              onTouchStart={(e) => {
                touchStartXRef.current = e.touches[0]?.clientX ?? null;
              }}
              onTouchEnd={(e) => {
                const startX = touchStartXRef.current;
                const endX = e.changedTouches[0]?.clientX ?? null;
                if (startX !== null && endX !== null && Math.abs(endX - startX) > 45) {
                  stepShade(endX < startX ? 1 : -1);
                }
                touchStartXRef.current = null;
              }}
            >
              <video ref={videoRef} playsInline muted className="hidden" />
              <canvas
                ref={canvasRef}
                className="h-full w-full object-contain"
                aria-label="Virtual try-on preview"
              />

              {!modelReady && (
                <div className="absolute inset-0 bg-black/80 flex flex-col items-center justify-center gap-3 p-6">
                  <p className="text-sm font-bold">
                    Getting the mirror ready… {loadPct}%
                  </p>
                  <div className="w-56 h-2 rounded-full bg-white/15 overflow-hidden">
                    <div
                      className="h-full bg-[#F3B7C9] transition-all"
                      style={{ width: `${loadPct}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Live aria-live announcements */}
              <div aria-live="polite" className="sr-only">
                {currentSku
                  ? `${currentSku.productName} ${currentSku.shadeName}, ${AMOUNT_LABELS[activeArea][currentAmountIdx]}`
                  : ""}
                {lightReport.message ?? ""}
              </div>

              {lightReport.message && modelReady && (
                <div className="absolute top-3 left-3 right-3 rounded-xl bg-amber-500/90 text-black px-3 py-2 text-xs font-bold flex items-center gap-2">
                  <Sun className="h-4 w-4 shrink-0" />
                  <span>{lightReport.message}</span>
                </div>
              )}

              {noFaceHint && modelReady && (
                <div className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/75 px-4 py-1.5 text-xs font-semibold text-white">
                  {mode === "selfie"
                    ? "We couldn't find a face. Try a clearer, front-facing photo."
                    : "Bring your face into the frame"}
                </div>
              )}

              {fpsWarning && mode === "live" && (
                <div className="absolute bottom-12 left-3 right-3 rounded-xl bg-black/80 border border-white/20 px-3 py-2 text-xs flex items-center justify-between gap-2">
                  <span>Your phone is struggling with live mode. Try selfie mode for smoother results.</span>
                  <button
                    type="button"
                    onClick={() => selfieInputRef.current?.click()}
                    className="rounded-lg bg-white/15 px-2.5 py-1 font-bold shrink-0"
                  >
                    Selfie mode
                  </button>
                </div>
              )}

              {/* Foundation half-face slider */}
              {activeArea === "face_base" && look.face_base && modelReady && (
                <div className="absolute inset-x-4 bottom-4 flex items-center gap-2 rounded-full bg-black/70 px-3 py-1.5 text-[11px]">
                  <span>Bare</span>
                  <input
                    type="range"
                    min={10}
                    max={90}
                    value={Math.round(splitRatio * 100)}
                    onChange={(e) => setSplitRatio(Number(e.target.value) / 100)}
                    aria-label="Foundation half-face comparison slider"
                    className="flex-1 accent-[#F3B7C9]"
                  />
                  <span>{look.face_base.sku.shadeName}</span>
                </div>
              )}

              {mode === "selfie" && (
                <button
                  type="button"
                  onClick={() => selfieInputRef.current?.click()}
                  className="absolute top-3 right-3 rounded-xl bg-black/70 hover:bg-black px-3 py-1.5 text-xs font-bold"
                >
                  Use another photo
                </button>
              )}
            </div>
          )}

          <input
            ref={selfieInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => void handleSelfieUpload(e)}
            className="hidden"
          />
        </div>

        {/* Controls Panel */}
        <aside className="w-full lg:w-[360px] border-t lg:border-t-0 lg:border-l border-white/10 bg-[#171C19] p-4 flex flex-col gap-4 overflow-y-auto">
          {/* Amount Pill */}
          {currentSku && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-white/70">
                <span>Amount</span>
                <span>{currentSku.finish}</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-black/40 p-1">
                {AMOUNT_LABELS[activeArea].map((lbl, idx) => (
                  <button
                    key={lbl}
                    type="button"
                    onClick={() => setAmount(idx as AmountIndex)}
                    className={cn(
                      "min-h-[40px] rounded-xl text-xs font-bold transition",
                      currentAmountIdx === idx
                        ? "bg-[#9C2F55] text-white"
                        : "text-white/70 hover:text-white"
                    )}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Area Tabs */}
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {ALL_AREAS.map((area) => (
              <button
                key={area}
                type="button"
                onClick={() => setActiveArea(area)}
                className={cn(
                  "min-h-[38px] shrink-0 rounded-full px-3 text-xs font-bold transition",
                  activeArea === area
                    ? "bg-white text-black"
                    : "bg-white/10 text-white/80 hover:bg-white/20"
                )}
              >
                {AREA_LABELS[area]}
              </button>
            ))}
          </div>

          {/* Product Switcher */}
          {currentSku && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setProductPickerOpen((v) => !v)}
                className="w-full min-h-[44px] rounded-2xl bg-white/10 hover:bg-white/15 px-3.5 py-2 text-left flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-xs font-extrabold truncate">{currentSku.productName}</p>
                  <p className="text-[11px] text-white/70 truncate">
                    {currentSku.brand} · ₹{Math.round(currentSku.pricePaise / 100)}
                  </p>
                </div>
                <ChevronDown className="h-4 w-4 shrink-0" />
              </button>

              {productPickerOpen && (
                <div className="rounded-2xl border border-white/15 bg-[#121614] p-3 space-y-2 max-h-56 overflow-y-auto">
                  <div className="flex items-center gap-2 rounded-xl bg-white/10 px-2.5 py-1.5">
                    <Search className="h-3.5 w-3.5 text-white/60" />
                    <input
                      type="text"
                      value={searchQ}
                      onChange={(e) => setSearchQ(e.target.value)}
                      placeholder="Search product or shade"
                      className="w-full bg-transparent text-xs text-white outline-none"
                    />
                  </div>
                  <select
                    value={familyFilter}
                    onChange={(e) => setFamilyFilter(e.target.value)}
                    className="w-full rounded-xl bg-white/10 px-2.5 py-1.5 text-xs text-white"
                    aria-label="Filter by shade family"
                  >
                    <option value="">All shade families</option>
                    <option value="nude">Nude</option>
                    <option value="pink">Pink</option>
                    <option value="red">Red</option>
                    <option value="berry">Berry</option>
                    <option value="coral">Coral</option>
                    <option value="brown">Brown</option>
                  </select>
                  {areaSkus.map((sk) => (
                    <button
                      key={sk.skuCode}
                      type="button"
                      onClick={() => {
                        selectSku(sk);
                        setProductPickerOpen(false);
                      }}
                      className="w-full flex items-center gap-2.5 rounded-xl p-2 text-left hover:bg-white/10 text-xs"
                    >
                      <span
                        className="h-5 w-5 rounded-full border border-white/20 shrink-0"
                        style={{ backgroundColor: sk.shadeHex }}
                      />
                      <span className="truncate flex-1">
                        {sk.productName} — {sk.shadeName}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Shade Swatches */}
          {loadingCatalog ? (
            <div className="h-16 rounded-2xl bg-white/10 animate-pulse" />
          ) : productShades.length === 0 ? (
            <p className="text-xs text-white/60">
              No try-on shades available for {AREA_LABELS[activeArea]} yet.
            </p>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2.5">
                {productShades.map((sk) => {
                  const selected = currentSku?.skuCode === sk.skuCode;
                  return (
                    <button
                      key={sk.skuCode}
                      type="button"
                      onClick={() => selectSku(sk)}
                      aria-label={`${sk.shadeName} (${sk.finish})${sk.inStock ? "" : ", out of stock"}`}
                      className={cn(
                        "relative h-11 w-11 rounded-full border-2 transition",
                        selected ? "border-white scale-110" : "border-white/20 hover:border-white/60"
                      )}
                      style={{ backgroundColor: sk.shadeHex }}
                    >
                      {!sk.inStock && (
                        <span className="absolute inset-0 flex items-center justify-center">
                          <span className="h-0.5 w-8 rotate-45 bg-white/80" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {currentSku && (
                <div className="flex items-center justify-between text-xs pt-1">
                  <span>
                    <strong>{currentSku.shadeName}</strong> · {currentSku.finish}
                  </span>
                  {!currentSku.inStock && (
                    <button
                      type="button"
                      onClick={() => {
                        void joinWaitlistApi({
                          product: currentSku.productCode,
                          colour: currentSku.shadeName,
                        }).then((r) => {
                          toast(
                            r.ok
                              ? "We'll notify you when back in stock."
                              : "Sign in to join the waitlist."
                          );
                        });
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-bold"
                    >
                      <Bell className="h-3 w-3" /> Notify me
                    </button>
                  )}
                </div>
              )}

              {onUpdateCartSku && currentSku && currentSku.skuCode !== initialSkuCode && (
                <button
                  type="button"
                  onClick={() => {
                    onUpdateCartSku(currentSku.skuCode);
                    handleClose();
                  }}
                  className="w-full min-h-[44px] rounded-xl bg-white text-black text-xs font-extrabold"
                >
                  Update cart to {currentSku.shadeName}
                </button>
              )}
            </div>
          )}

          {/* Look Tray */}
          <div className="mt-auto border-t border-white/10 pt-3 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-white/80">
                Your look ({lookList.length})
              </span>
              <span className="font-extrabold">
                ₹{lookTotalRupees.toLocaleString("en-IN")}
              </span>
            </div>

            {lookList.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {lookList.map((l) => (
                  <span
                    key={l.sku.area}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px]"
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: l.sku.shadeHex }}
                    />
                    <span className="truncate max-w-[120px]">{l.sku.shadeName}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setLook((prev) => {
                          const next = { ...prev };
                          delete next[l.sku.area];
                          return next;
                        })
                      }
                      aria-label={`Remove ${l.sku.shadeName}`}
                      className="text-white/60 hover:text-white"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}

            <button
              type="button"
              disabled={lookList.length === 0 || addingLook}
              onClick={() => void handleAddWholeLook()}
              className="w-full min-h-[46px] rounded-2xl bg-[#9C2F55] hover:bg-[#822446] disabled:opacity-40 text-white text-xs font-extrabold inline-flex items-center justify-center gap-2"
            >
              <ShoppingBag className="h-4 w-4" />
              {addingLook ? "Adding look…" : "Add whole look to cart"}
            </button>
          </div>
        </aside>
      </div>

      {/* Compare Modal */}
      {compareOpen && frozenSource && currentSku && (
        <CompareOverlay
          source={frozenSource}
          landmarks={frozenLandmarks}
          area={activeArea}
          sku={currentSku}
          shades={productShades}
          currentAmountIdx={currentAmountIdx}
          shadesMode={compareShadesMode}
          onToggleShadesMode={() => setCompareShadesMode((v) => !v)}
          onChooseAmount={(idx) => {
            setAmount(idx);
            setCompareOpen(false);
          }}
          onChooseShade={(sk) => {
            selectSku(sk);
            setCompareOpen(false);
          }}
          onClose={() => setCompareOpen(false)}
        />
      )}

      {/* Snapshot Sheet */}
      {snapshotUrl && (
        <div className="fixed inset-0 z-[60] bg-black/80 flex items-center justify-center p-4">
          <div className="max-w-lg w-full rounded-3xl bg-[#1A201D] border border-white/15 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold">Your snapshot</h3>
              <button
                type="button"
                onClick={() => setSnapshotUrl(null)}
                className="h-9 w-9 grid place-items-center rounded-full bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img src={snapshotUrl} alt="Try-on snapshot" className="w-full rounded-2xl" />
            <div className="flex flex-wrap gap-2">
              <a
                href={snapshotUrl}
                download="hypermart-virtual-mirror.jpg"
                className="min-h-[44px] flex-1 rounded-xl bg-[#9C2F55] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                <Download className="h-4 w-4" /> Save to phone
              </a>
              {typeof navigator !== "undefined" && "share" in navigator && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const blob = await (await fetch(snapshotUrl)).blob();
                      const file = new File([blob], "hypermart-mirror.jpg", {
                        type: "image/jpeg",
                      });
                      await navigator.share({ files: [file], title: "HyperMart Virtual Mirror" });
                    } catch {
                      // user cancelled
                    }
                  }}
                  className="min-h-[44px] flex-1 rounded-xl bg-white/10 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Share2 className="h-4 w-4" /> Share
                </button>
              )}
              <button
                type="button"
                onClick={() => setSnapshotUrl(null)}
                className="min-h-[44px] rounded-xl bg-white/10 px-4 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <RotateCcw className="h-4 w-4" /> Retake
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CompareOverlay({
  source,
  landmarks,
  area,
  sku,
  shades,
  currentAmountIdx,
  shadesMode,
  onToggleShadesMode,
  onChooseAmount,
  onChooseShade,
  onClose,
}: {
  source: HTMLCanvasElement;
  landmarks: LandmarkPoint[] | null;
  area: TryOnArea;
  sku: TryOnSkuItem;
  shades: TryOnSkuItem[];
  currentAmountIdx: AmountIndex;
  shadesMode: boolean;
  onToggleShadesMode: () => void;
  onChooseAmount: (idx: AmountIndex) => void;
  onChooseShade: (sk: TryOnSkuItem) => void;
  onClose: () => void;
}) {
  const c0 = useRef<HTMLCanvasElement | null>(null);
  const c1 = useRef<HTMLCanvasElement | null>(null);
  const c2 = useRef<HTMLCanvasElement | null>(null);

  const panels = useMemo(() => {
    if (!shadesMode) {
      return ([0, 1, 2] as AmountIndex[]).map((idx) => ({
        key: `amt-${idx}`,
        label: AMOUNT_LABELS[area][idx],
        alpha: sku.amountLevels[idx],
        hex: sku.shadeHex,
        finish: sku.finish,
        onPick: () => onChooseAmount(idx),
      }));
    }
    const curI = Math.max(
      0,
      shades.findIndex((s) => s.skuCode === sku.skuCode)
    );
    const picked = [0, 1, 2].map((offset) => shades[(curI + offset) % shades.length] ?? sku);
    return picked.map((s, idx) => ({
      key: `sh-${idx}-${s.skuCode}`,
      label: s.shadeName,
      alpha: s.amountLevels[currentAmountIdx],
      hex: s.shadeHex,
      finish: s.finish,
      onPick: () => onChooseShade(s),
    }));
  }, [shadesMode, area, sku, shades, currentAmountIdx, onChooseAmount, onChooseShade]);

  useEffect(() => {
    const renderer = new TryOnRenderer();
    const refs = [c0.current, c1.current, c2.current];
    panels.forEach((p, idx) => {
      const canvas = refs[idx];
      if (!canvas) return;
      canvas.width = Math.min(360, source.width || 360);
      canvas.height = Math.round(
        (canvas.width * (source.height || 270)) / (source.width || 360)
      );
      renderer.render(canvas, source, landmarks, {}, {
        mirrored: false,
        splitRatio: 0.5,
        reducedMotion: true,
        overrideLayer: {
          area,
          alpha: p.alpha,
          hex: p.hex,
          finish: p.finish,
        },
      });
    });
  }, [panels, source, landmarks, area]);

  const refs = [c0, c1, c2];

  return (
    <div className="fixed inset-0 z-[60] bg-black/85 flex items-center justify-center p-4">
      <div className="max-w-5xl w-full rounded-3xl bg-[#1A201D] border border-white/15 p-5 space-y-4 max-h-[92vh] overflow-y-auto">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-extrabold">
            {shadesMode ? "Compare 3 shades" : "Compare 3 amounts"}
          </h3>
          <div className="flex items-center gap-2">
            {shades.length >= 2 && (
              <button
                type="button"
                onClick={onToggleShadesMode}
                className="min-h-[36px] rounded-xl bg-white/10 px-3 text-xs font-bold"
              >
                {shadesMode ? "Compare amounts" : "Compare shades"}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-9 w-9 grid place-items-center rounded-full bg-white/10"
              aria-label="Close compare"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          {panels.map((p, idx) => (
            <div
              key={p.key}
              className="rounded-2xl border border-white/15 bg-black/40 p-3 space-y-2.5 text-center"
            >
              <canvas ref={refs[idx]} className="w-full rounded-xl" />
              <p className="text-xs font-extrabold">{p.label}</p>
              <button
                type="button"
                onClick={p.onPick}
                className="w-full min-h-[40px] rounded-xl bg-[#9C2F55] hover:bg-[#822446] text-xs font-bold text-white"
              >
                Choose this
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
