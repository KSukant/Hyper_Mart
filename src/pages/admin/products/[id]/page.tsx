import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import {
  ChevronLeft,
  Upload,
  Plus,
  Trash2,
  CheckCircle2,
  ShieldCheck,
  Save,
  Globe,
  Truck,
  RotateCcw,
  Package,
} from "lucide-react";
import { useHm } from "@/store/hm";
import type { AdminProduct } from "@/types/admin";
import { isApiDataSource, uploadImageApi } from "@/lib/api/http";
import {
  addProductMediaApi,
  assignProductMakerApi,
  deleteProductMediaApi,
  getProductMediaApi,
  listMakersApi,
  uploadProductVideoApi,
  type MakerItem,
  type ProductMediaItem,
} from "@/lib/api/batch4";
import { describeApiError, useAdminResource, type AdminBrand, type AdminCategory, type AdminReturnPolicy } from "@/lib/api/adminSync";
import { useAdminProducts } from "@/lib/api/useAdminProducts";
import {
  addSkuAdminApi,
  createProductAdminApi,
  fetchPriceHistoryApi,
  fetchProductDetailAdminApi,
  updateProductAdminApi,
  updateSkuPriceAdminApi,
  type AdminProductDetail,
  type PriceHistoryRow,
} from "@/lib/api/adminCatalogue";
import { AdminLoadState } from "@/components/admin/AdminLoadState";
import { toast } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { CompatibilityGrid } from "@/components/admin/fit/CompatibilityGrid";

/** Loads what the editor needs, then renders it. Local mode edits the master catalogue; api mode edits the backend's. */
export default function ProductEditorPage() {
  const params = useParams();
  const id = params?.id as string | undefined;
  const api = isApiDataSource();
  const { products } = useAdminProducts();
  const brands = useAdminResource("brands");
  const categories = useAdminResource("categories");
  const policies = useAdminResource("returnPolicies");
  const [detail, setDetail] = useState<AdminProductDetail | null>(null);
  const [detailError, setDetailError] = useState<string | undefined>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!api || !id) return;
    let live = true;
    void fetchProductDetailAdminApi(id).then((res) => {
      if (!live) return;
      if (res.ok) {
        setDetail(res.data);
        setDetailError(undefined);
      } else setDetailError(res.error.message);
    });
    return () => {
      live = false;
    };
  }, [api, id, attempt]);

  if (!api) {
    const existing = products.find((p) => p.id === id) || products[0];
    return <ProductEditor existing={existing} />;
  }

  const ready = Boolean(brands.data && categories.data && policies.data && (!id || detail));
  if (!ready) {
    return (
      <div className="mx-auto max-w-6xl space-y-4">
        <AdminLoadState
          resources={[
            brands,
            categories,
            policies,
            { error: detailError, loading: Boolean(id) && !detail && !detailError, reload: async () => setAttempt((n) => n + 1) },
          ]}
          what="the product"
        />
      </div>
    );
  }
  const first = detail?.skus[0];
  const existing: AdminProduct = detail
    ? {
        id: detail.productCode,
        name: detail.name,
        sku: first?.skuCode ?? "",
        brand: brands.data?.find((b) => b.brandCode === detail.brandCode)?.name ?? detail.brandCode,
        category: detail.categoryCode,
        domain: detail.department,
        packSize: detail.unit,
        price: first?.price ?? 0,
        compareAtPrice: first?.mrp ?? 0,
        stock: detail.available,
        status: detail.status === "active" ? "Active" : "Draft",
        image: detail.images[0]?.src ?? "",
        description: detail.description,
        lowStockThreshold: 5,
        variants: [],
        compliance: { meetsStandards: true, nonHazardous: true, packagingComplies: true },
      }
    : {
        id: "",
        name: "",
        sku: "",
        brand: "",
        category: "",
        domain: "food",
        packSize: "",
        price: 0,
        compareAtPrice: 0,
        stock: 0,
        status: "Draft",
        image: "",
        description: "",
        lowStockThreshold: 5,
        variants: [],
        compliance: { meetsStandards: true, nonHazardous: true, packagingComplies: true },
      };
  return (
    <ProductEditor
      key={detail?.productCode ?? "new"}
      existing={existing}
      backend={{ detail, brands: brands.data!, categories: categories.data!, policies: policies.data! }}
    />
  );
}

interface BackendEditorData {
  detail: AdminProductDetail | null;
  brands: AdminBrand[];
  categories: AdminCategory[];
  policies: AdminReturnPolicy[];
}

function ProductEditor({ existing, backend }: { existing: AdminProduct; backend?: BackendEditorData }) {
  const navigate = useNavigate();
  const setCatalogOverride = useHm((s) => s.setCatalogOverride);
  const detail = backend?.detail ?? null;
  const isNew = Boolean(backend) && !detail;

  const [name, setName] = useState(existing.name);
  const [brand, setBrand] = useState(existing.brand);
  const [category, setCategory] = useState(existing.category);
  const [sku, setSku] = useState(existing.sku);
  const [description, setDescription] = useState(existing.description);
  const [price, setPrice] = useState(existing.price);
  const [comparePrice, setComparePrice] = useState(existing.compareAtPrice || 2899);
  const [status, setStatus] = useState<"Draft" | "Live">(existing.status === "Active" ? "Live" : "Draft");
  const [threshold, setThreshold] = useState(existing.lowStockThreshold || 20);

  const [variants, setVariants] = useState(
    existing.variants.length > 0
      ? existing.variants
      : [
          { color: "Olive", sku: "HFL-32-OLV", price: 2499, stock: 120 },
          { color: "Black", sku: "HFL-32-BLK", price: 2499, stock: 85 },
          { color: "Pacific Blue", sku: "HFL-32-BLU", price: 2499, stock: 64 },
        ]
  );

  const [compliance, setCompliance] = useState({
    standards: true,
    nonHazardous: true,
    packaging: true,
  });

  /* ── api mode: the fields the backend needs, and one row per SKU ── */
  interface SkuRow {
    skuCode: string;
    variantKey: string;
    skuName: string;
    barcode: string;
    price: number;
    mrp: number;
    memberPrice: number | "";
    available: number;
    isNew: boolean;
    saved: { price: number; mrp: number; memberPrice: number | "" };
  }
  const [productCode, setProductCode] = useState(detail?.productCode ?? "");
  const [slug, setSlug] = useState(detail?.slug ?? "");
  const [department, setDepartment] = useState<AdminProductDetail["department"]>(detail?.department ?? "food");
  const [brandCode, setBrandCode] = useState(detail?.brandCode ?? backend?.brands[0]?.brandCode ?? "");
  const [categoryCode, setCategoryCode] = useState(detail?.categoryCode ?? "");
  const [returnPolicyCode, setReturnPolicyCode] = useState(detail?.returnPolicyCode ?? backend?.policies[0]?.policyCode ?? "");
  const [hsn, setHsn] = useState(detail?.hsnCode ?? "");
  const [gst, setGst] = useState(detail?.gstRatePct ?? 18);
  const [unit, setUnit] = useState(detail?.unit ?? "");
  const [subscribable, setSubscribable] = useState(Boolean(detail?.subscribable));
  const [imageSrc, setImageSrc] = useState(detail?.images.find((i) => i.isPrimary)?.src ?? detail?.images[0]?.src ?? "");
  const [imageThumb, setImageThumb] = useState("");
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [makers, setMakers] = useState<MakerItem[]>([]);
  const [selectedMakerId, setSelectedMakerId] = useState<string>("");
  const [productVideos, setProductVideos] = useState<ProductMediaItem[]>([]);
  const [handlingTags, setHandlingTags] = useState<string[]>(() =>
    ((detail as unknown as { handling?: string[] } | undefined)?.handling ?? [])
  );

  useEffect(() => {
    if (!backend) return;
    void listMakersApi(true).then((res) => {
      if (res.ok) setMakers(res.data.items);
    });
    if (detail?.slug) {
      void getProductMediaApi(detail.slug).then((res) => {
        if (res.ok) {
          setProductVideos(res.data.media.filter((m) => m.kind === "video"));
          if (res.data.maker) setSelectedMakerId(res.data.maker.id);
        }
      });
    }
  }, [backend, detail?.slug]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "error" | "warn" | "ok"; text: string } | null>(null);
  const [skuRows, setSkuRows] = useState<SkuRow[]>(() =>
    detail
      ? detail.skus.map((k) => ({
          skuCode: k.skuCode,
          variantKey: k.variantKey,
          skuName: k.skuName,
          barcode: k.barcode,
          price: k.price ?? 0,
          mrp: k.mrp ?? 0,
          memberPrice: k.memberPrice ?? "",
          available: k.available,
          isNew: false,
          saved: { price: k.price ?? 0, mrp: k.mrp ?? 0, memberPrice: k.memberPrice ?? "" },
        }))
      : [{ skuCode: "", variantKey: "default", skuName: "", barcode: "", price: 0, mrp: 0, memberPrice: "", available: 0, isNew: true, saved: { price: 0, mrp: 0, memberPrice: "" } }],
  );
  const [history, setHistory] = useState<{ sku: string; rows: PriceHistoryRow[] } | null>(null);
  const categoryChoices = (backend?.categories ?? []).filter((c) => c.department === department);

  const patchRow = (i: number, patch: Partial<SkuRow>) => setSkuRows((rows) => rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const addSkuRow = () =>
    setSkuRows((rows) => [
      ...rows,
      { skuCode: "", variantKey: "", skuName: "", barcode: "", price: rows[0]?.price ?? 0, mrp: rows[0]?.mrp ?? 0, memberPrice: "", available: 0, isNew: true, saved: { price: 0, mrp: 0, memberPrice: "" } },
    ]);
  const showHistory = async (skuCode: string) => {
    const res = await fetchPriceHistoryApi(skuCode);
    if (res.ok) setHistory({ sku: skuCode, rows: res.data });
    else setNotice({ kind: "error", text: describeApiError(res.error) });
  };

  const saveBackend = async (publish: boolean) => {
    setNotice(null);
    const nextStatus = publish ? ("active" as const) : ("draft" as const);
    if (isNew) {
      if (!name.trim() || !productCode.trim() || !slug.trim() || !categoryCode || !brandCode || !hsn.trim() || !unit.trim()) {
        setNotice({ kind: "error", text: "Fill in product code, slug, name, brand, category, HSN code and unit." });
        return;
      }
      setBusy(true);
      const res = await createProductAdminApi({
        productCode,
        slug,
        name,
        department,
        categoryCode,
        brandCode,
        returnPolicyCode,
        hsnCode: hsn,
        gstRatePct: gst,
        description,
        unit,
        status: nextStatus,
        subscribable,
        imageSrc: imageSrc || undefined,
        skus: skuRows.map((r) => ({
          skuCode: r.skuCode,
          variantKey: r.variantKey,
          skuName: r.skuName || name,
          barcode: r.barcode,
          price: r.price,
          mrp: r.mrp,
          memberPrice: r.memberPrice === "" ? null : r.memberPrice,
        })),
      });
      setBusy(false);
      if (!res.ok) return setNotice({ kind: "error", text: describeApiError(res.error) });
      toast(publish ? "Product published live to HyperMart catalog!" : "Draft saved & product hidden from storefront.");
      navigate("/admin/products");
      return;
    }
    if (reason.trim().length < 3) {
      setNotice({ kind: "error", text: "Enter a reason for this change (at least 3 characters)." });
      return;
    }
    setBusy(true);
    const code = detail!.productCode;
    const patch = await updateProductAdminApi(
      code,
      { name: name.trim(), description: description.trim() || name.trim(), brandCode, categoryCode, returnPolicyCode, hsnCode: hsn.trim(), gstRatePct: gst, unit: unit.trim(), status: nextStatus, subscribable, handling: handlingTags } as never,
      reason.trim(),
    );
    if (!patch.ok) {
      setBusy(false);
      return setNotice({ kind: "error", text: describeApiError(patch.error) });
    }
    const problems: string[] = [];
    const approvals: string[] = [];
    for (const r of skuRows) {
      if (r.isNew) {
        const res = await addSkuAdminApi(code, {
          skuCode: r.skuCode,
          variantKey: r.variantKey,
          skuName: r.skuName || name,
          barcode: r.barcode,
          price: r.price,
          mrp: r.mrp,
          memberPrice: r.memberPrice === "" ? null : r.memberPrice,
        });
        if (!res.ok) problems.push(`${r.skuCode || "new SKU"}: ${describeApiError(res.error)}`);
      } else if (r.price !== r.saved.price || r.mrp !== r.saved.mrp || r.memberPrice !== r.saved.memberPrice) {
        const res = await updateSkuPriceAdminApi(
          r.skuCode,
          { price: r.price, mrp: r.mrp, memberPrice: r.memberPrice === "" ? null : r.memberPrice },
          reason.trim(),
        );
        if (!res.ok) problems.push(`${r.skuCode}: ${describeApiError(res.error)}`);
        else if (res.data.status === "approval_required") {
          approvals.push(`${r.skuCode}: a ${res.data.pctChange}% change is above the ${res.data.thresholdPct}% limit, so it needs approval. The price was not changed.`);
        }
      }
    }
    setBusy(false);
    if (problems.length > 0) return setNotice({ kind: "error", text: problems.join(" ") });
    if (approvals.length > 0) {
      return setNotice({ kind: "warn", text: `Approval required — ${approvals.join(" ")}` });
    }
    toast(publish ? "Product published live to HyperMart catalog!" : "Draft saved & product hidden from storefront.");
    navigate("/admin/products");
  };

  const discontinue = async () => {
    if (reason.trim().length < 3) return setNotice({ kind: "error", text: "Enter a reason for this change (at least 3 characters)." });
    setBusy(true);
    const res = await updateProductAdminApi(detail!.productCode, { status: "discontinued" }, reason.trim());
    setBusy(false);
    if (!res.ok) return setNotice({ kind: "error", text: describeApiError(res.error) });
    toast("Product discontinued and hidden from the storefront.");
    navigate("/admin/products");
  };

  const totalStock = backend ? skuRows.reduce((acc, r) => acc + r.available, 0) : variants.reduce((acc, v) => acc + (Number(v.stock) || 0), 0);

  const handleSave = (publish: boolean) => {
    setStatus(publish ? "Live" : "Draft");
    if (backend) {
      void saveBackend(publish);
      return;
    }
    setCatalogOverride(existing.id, {
      name: name.trim() || existing.name,
      description: description.trim() || existing.description,
      price: Math.max(1, Math.round(Number(price) || existing.price)),
      mrp: Math.max(Math.round(Number(comparePrice) || existing.compareAtPrice || existing.price), Math.round(Number(price) || existing.price)),
      active: publish,
    });
    toast(publish ? "Product published live to HyperMart catalog!" : "Draft saved & product hidden from storefront.");
    navigate("/admin/products");
  };

  const addVariant = () => {
    setVariants((prev) => [
      ...prev,
      { color: "New Color", sku: `${sku}-${prev.length + 1}`, price, stock: 50 },
    ]);
  };

  const removeVariant = (index: number) => {
    setVariants((prev) => prev.filter((_, i) => i !== index));
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* ── 1. Breadcrumbs & Action Bar ── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-neutral-200 pb-4">
        <div>
          <div className="flex items-center gap-1.5 text-xs text-neutral-500 font-semibold mb-1">
            <Link to="/admin/products" className="hover:text-emerald-700">
              Products
            </Link>
            <span>/</span>
            <span className="text-neutral-800">{isNew ? "New product" : "Edit product"}</span>
          </div>
          <h1 className="font-display text-2xl font-extrabold text-neutral-900">
            {name || "Untitled Product"}
          </h1>
          <p className="text-xs text-neutral-500">Keep your product information accurate and up to date across HyperMart.</p>
        </div>

        <div className="flex items-center gap-3">
          {/* Status Toggle */}
          <div className="flex items-center rounded-xl border border-neutral-200 bg-neutral-100 p-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => setStatus("Draft")}
              className={cn(
                "rounded-lg px-3 py-1 transition cursor-pointer",
                status === "Draft" ? "bg-white text-neutral-900 shadow-2xs" : "text-neutral-500"
              )}
            >
              Draft
            </button>
            <button
              type="button"
              onClick={() => setStatus("Live")}
              className={cn(
                "rounded-lg px-3 py-1 transition cursor-pointer",
                status === "Live" ? "bg-emerald-700 text-white shadow-2xs" : "text-neutral-500"
              )}
            >
              Live
            </button>
          </div>

          <button
            type="button"
            onClick={() => handleSave(false)}
            className="flex h-10 items-center gap-1.5 rounded-xl border border-neutral-200 bg-white px-3.5 text-xs font-bold text-neutral-700 hover:bg-neutral-50 transition cursor-pointer shadow-2xs"
          >
            <Save className="h-4 w-4" />
            <span>Save draft</span>
          </button>

          <button
            type="button"
            onClick={() => handleSave(true)}
            className="flex h-10 items-center gap-1.5 rounded-xl bg-[#C6F04A] px-4 text-xs font-extrabold text-[#073922] shadow-sm hover:bg-[#b8e43e] transition cursor-pointer"
          >
            <Globe className="h-4 w-4" />
            <span>Publish product</span>
          </button>
        </div>
      </div>

      {notice && (
        <p
          role="alert"
          data-testid="product-save-notice"
          className={cn(
            "rounded-xl border px-4 py-2.5 text-xs font-semibold",
            notice.kind === "error" && "border-rose-200 bg-rose-50 text-rose-700",
            notice.kind === "warn" && "border-amber-200 bg-amber-50 text-amber-800",
            notice.kind === "ok" && "border-emerald-200 bg-emerald-50 text-emerald-800",
          )}
        >
          {notice.text}
        </p>
      )}

      {/* ── 2. Grid Layout: Main Details + Side Panels ── */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.8fr_1fr] gap-6">
        {/* Left Column: Product Info, Media, Variants */}
        <div className="space-y-6">
          {/* Product Media Gallery */}
          <div className="rounded-2xl border border-neutral-200/80 bg-white p-6 shadow-2xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-neutral-900 uppercase tracking-wider">Product imagery</h2>
              <div className="flex items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    setUploadError(null);
                    setUploadingImage(true);
                    const res = await uploadImageApi("product-image", file);
                    setUploadingImage(false);
                    if (!res.ok) {
                      setUploadError(res.error.message);
                      return;
                    }
                    setImageSrc(res.data.url);
                    setImageThumb(res.data.thumbUrl);
                    toast("Product image uploaded.");
                  }}
                />
                <button
                  type="button"
                  disabled={uploadingImage}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-900 disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {uploadingImage ? "Uploading…" : "Upload image"}
                </button>
                {imageSrc && (
                  <button
                    type="button"
                    onClick={() => {
                      setImageSrc("");
                      setImageThumb("");
                      setUploadError(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-neutral-200 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </button>
                )}
              </div>
            </div>
            {uploadError && (
              <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                {uploadError}
              </p>
            )}
            <div className="flex flex-col sm:flex-row gap-4 items-start">
              <div className="relative aspect-square w-full sm:w-56 rounded-2xl bg-neutral-100 border border-neutral-200 grid place-items-center overflow-hidden">
                {imageThumb || imageSrc ? (
                  <img src={imageThumb || imageSrc} alt={name || "Product preview"} className="h-full w-full object-cover" />
                ) : (
                  <Package className="h-16 w-16 text-emerald-800" />
                )}
                <span className="absolute bottom-2 left-2 rounded-md bg-black/60 px-2 py-0.5 text-[10px] font-bold text-white">
                  Primary
                </span>
              </div>
              <div className="flex-1 space-y-2 text-xs text-neutral-600">
                <p>Upload a JPEG, PNG, or WEBP photo (max 5 MB), or enter an existing image path below. Click Save to persist on the product.</p>
                {imageSrc && (
                  <p className="font-mono text-[11px] text-emerald-800 break-all">Saved URL: {imageSrc}</p>
                )}
              </div>
            </div>

            {backend && detail && (
              <div className="pt-4 border-t border-neutral-100 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-neutral-800">Product demonstration video (MP4/WebM, max 25 MB)</p>
                    <p className="text-[11px] text-neutral-500">Shown in the vertical player on the product gallery.</p>
                  </div>
                  <div>
                    <input
                      ref={videoInputRef}
                      type="file"
                      accept="video/mp4,video/webm"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file || !detail.slug) return;
                        setUploadingVideo(true);
                        const up = await uploadProductVideoApi(file);
                        if (!up.ok) {
                          setUploadingVideo(false);
                          setUploadError(up.error.message);
                          return;
                        }
                        const saved = await addProductMediaApi(detail.slug, {
                          kind: "video",
                          objectKey: up.data.objectKey,
                          caption: `${name} demo video`,
                        });
                        setUploadingVideo(false);
                        if (!saved.ok) {
                          setUploadError(saved.error.message);
                          return;
                        }
                        setProductVideos((prev) => [...prev, saved.data]);
                        toast("Product video uploaded.");
                      }}
                    />
                    <button
                      type="button"
                      disabled={uploadingVideo}
                      onClick={() => videoInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-700 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {uploadingVideo ? "Uploading video…" : "Upload video"}
                    </button>
                  </div>
                </div>
                {productVideos.length > 0 && (
                  <div className="flex flex-wrap gap-3">
                    {productVideos.map((v) => (
                      <div key={v.id} className="flex items-center gap-2 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs">
                        <span className="font-mono text-[11px] text-neutral-700">{v.objectKey}</span>
                        <button
                          type="button"
                          onClick={async () => {
                            const del = await deleteProductMediaApi(detail.slug, v.id);
                            if (del.ok) {
                              setProductVideos((prev) => prev.filter((item) => item.id !== v.id));
                              toast("Video removed.");
                            }
                          }}
                          className="text-rose-700 hover:underline font-semibold"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap items-end gap-3 pt-2">
                  <div className="flex-1 min-w-[200px]">
                    <label className="block text-xs font-bold text-neutral-700 mb-1">Maker / Artisan (&ldquo;Made by&rdquo; card)</label>
                    <select
                      value={selectedMakerId}
                      onChange={async (e) => {
                        const nextId = e.target.value;
                        setSelectedMakerId(nextId);
                        const res = await assignProductMakerApi(detail.slug, nextId || null);
                        if (res.ok) toast("Maker updated on product.");
                        else toast(res.error.message);
                      }}
                      className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-medium text-neutral-900 bg-white"
                    >
                      <option value="">None</option>
                      {makers.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.location})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* Feature Badges */}
            <div className="flex flex-wrap gap-2 pt-2 border-t border-neutral-100 text-[11px] font-semibold text-neutral-600">
              <span className="rounded-md bg-neutral-100 px-2.5 py-1">Cold for 24 hours</span>
              <span className="rounded-md bg-neutral-100 px-2.5 py-1">Leak-resistant</span>
              <span className="rounded-md bg-neutral-100 px-2.5 py-1">BPA-free</span>
              <span className="rounded-md bg-neutral-100 px-2.5 py-1">Built for anywhere</span>
            </div>
          </div>

          {backend && (
            <div className="rounded-2xl border border-neutral-200/80 bg-white p-6 shadow-2xs space-y-4" data-testid="catalogue-details">
              <h2 className="text-sm font-bold text-neutral-900 uppercase tracking-wider">Catalogue details</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-neutral-700 mb-1">Product code</label>
                  <input aria-label="Product code" value={productCode} readOnly={!isNew} onChange={(e) => setProductCode(e.target.value)} className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none font-mono" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-700 mb-1">URL slug</label>
                  <input aria-label="URL slug" value={slug} readOnly={!isNew} onChange={(e) => setSlug(e.target.value)} className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none font-mono" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-700 mb-1">Department</label>
                  <select aria-label="Department" value={department} disabled={!isNew} onChange={(e) => { setDepartment(e.target.value as typeof department); setCategoryCode(""); }} className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none bg-white">
                    <option value="food">Food & Grocery</option>
                    <option value="electronics">Electronics</option>
                    <option value="beauty">Beauty & Personal Care</option>
                    <option value="fashion">Fashion & Apparel</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-700 mb-1">Pack size / unit</label>
                  <input aria-label="Unit" value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="e.g. 30 ml" className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-700 mb-1">Return policy</label>
                  <select aria-label="Return policy" value={returnPolicyCode} onChange={(e) => setReturnPolicyCode(e.target.value)} className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none bg-white">
                    {backend.policies.map((r) => (
                      <option key={r.policyCode} value={r.policyCode}>{r.label}</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-neutral-700 mb-1">HSN code</label>
                    <input aria-label="HSN code" value={hsn} onChange={(e) => setHsn(e.target.value)} className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-neutral-700 mb-1">GST %</label>
                    <input aria-label="GST rate" type="number" min={0} max={28} value={gst} onChange={(e) => setGst(Number(e.target.value))} className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none" />
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <label className="flex items-center justify-between rounded-xl border border-neutral-200 bg-neutral-50/60 px-3 py-2.5 text-xs font-bold text-neutral-800">
                    <span>Eligible for Morning Basket subscription (5–7 AM)</span>
                    <input
                      type="checkbox"
                      aria-label="Eligible for Morning Basket subscription"
                      checked={subscribable}
                      onChange={(e) => setSubscribable(e.target.checked)}
                      className="h-4 w-4 accent-emerald-800"
                    />
                  </label>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-neutral-700 mb-1">Product image (existing image path)</label>
                  <input aria-label="Image path" value={imageSrc} onChange={(e) => setImageSrc(e.target.value)} placeholder="/products/example.png" className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none font-mono" />
                </div>
                {!isNew && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-neutral-700 mb-1">Reason for this change (audited)</label>
                    <input aria-label="Reason for this change" value={reason} onChange={(e) => setReason(e.target.value)} className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none" />
                  </div>
                )}
              </div>
              {!isNew && (
                <div className="flex items-center justify-between border-t border-neutral-100 pt-3 text-xs">
                  <span className="font-semibold text-neutral-500">Status on the storefront: <b className="text-neutral-800">{detail?.status}</b></span>
                  <button type="button" disabled={busy} onClick={() => void discontinue()} className="rounded-lg border border-rose-200 px-3 py-1.5 font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-60">
                    Discontinue product
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Product Core Attributes */}
          <div className="rounded-2xl border border-neutral-200/80 bg-white p-6 shadow-2xs space-y-4">
            <h2 className="text-sm font-bold text-neutral-900 uppercase tracking-wider">General information</h2>
            
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-neutral-700 mb-1">Product name</label>
                <input
                  type="text"
                  aria-label="Product name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-neutral-700 mb-1">Brand</label>
                  {backend ? (
                    <select
                      aria-label="Brand"
                      value={brandCode}
                      onChange={(e) => setBrandCode(e.target.value)}
                      className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none bg-white"
                    >
                      {backend.brands.map((b) => (
                        <option key={b.brandCode} value={b.brandCode}>{b.name}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={brand}
                      onChange={(e) => setBrand(e.target.value)}
                      className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none"
                    />
                  )}
                </div>
                <div>
                  <label className="block text-xs font-bold text-neutral-700 mb-1">SKU code</label>
                  <input
                    type="text"
                    aria-label="SKU code (main)"
                    value={backend ? (skuRows[0]?.skuCode ?? "") : sku}
                    readOnly={Boolean(backend) && !isNew}
                    onChange={(e) => (backend ? patchRow(0, { skuCode: e.target.value }) : setSku(e.target.value))}
                    className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-mono font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-neutral-700 mb-1">Category</label>
                {backend ? (
                  <select
                    aria-label="Category"
                    value={categoryCode}
                    onChange={(e) => setCategoryCode(e.target.value)}
                    className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none bg-white"
                  >
                    <option value="">Choose a category</option>
                    {categoryChoices.map((c) => (
                      <option key={c.categoryCode} value={c.categoryCode}>{c.name}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none"
                  />
                )}
              </div>

              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="text-xs font-bold text-neutral-700">Description</label>
                  <span className="text-[10px] text-neutral-400">{description.length}/2000</span>
                </div>
                <textarea
                  aria-label="Description"
                  rows={4}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-xl border border-neutral-200 p-3 text-xs font-medium text-neutral-900 focus:border-emerald-700 focus:outline-none"
                />
              </div>
            </div>
          </div>

          {backend ? (
          <>
          {/* Variants Matrix (backend SKUs) */}
          <div className="rounded-2xl border border-neutral-200/80 bg-white p-6 shadow-2xs space-y-4" data-testid="sku-table">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-neutral-900 uppercase tracking-wider">Variants & options</h2>
              <button type="button" onClick={addSkuRow} className="text-xs font-bold text-emerald-700 hover:underline flex items-center gap-1 cursor-pointer">
                <Plus className="h-3.5 w-3.5" />
                <span>Add variant</span>
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-neutral-200 text-neutral-400 font-bold uppercase text-[10px]">
                    <th className="py-2 px-2">Option</th>
                    <th className="py-2 px-2">SKU</th>
                    <th className="py-2 px-2">Barcode</th>
                    <th className="py-2 px-2 text-right">Price (₹)</th>
                    <th className="py-2 px-2 text-right">MRP (₹)</th>
                    <th className="py-2 px-2 text-right">Member (₹)</th>
                    <th className="py-2 px-2 text-right">Stock</th>
                    <th className="py-2 px-2 text-center">History</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {skuRows.map((r, i) => (
                    <tr key={i} data-testid="sku-row">
                      <td className="py-2.5 px-2"><input aria-label="Option name" value={r.skuName} onChange={(e) => patchRow(i, { skuName: e.target.value })} className="h-8 w-28 rounded-lg border border-neutral-200 px-2 text-xs font-medium" /></td>
                      <td className="py-2.5 px-2">
                        {i === 0 && isNew ? <span className="font-mono text-[11px]">{r.skuCode || "—"}</span> : (
                          <input aria-label="SKU code" value={r.skuCode} readOnly={!r.isNew} onChange={(e) => patchRow(i, { skuCode: e.target.value })} className="h-8 w-32 rounded-lg border border-neutral-200 px-2 font-mono text-[11px]" />
                        )}
                      </td>
                      <td className="py-2.5 px-2"><input aria-label="Barcode" value={r.barcode} readOnly={!r.isNew} onChange={(e) => patchRow(i, { barcode: e.target.value })} className="h-8 w-28 rounded-lg border border-neutral-200 px-2 font-mono text-[11px]" /></td>
                      <td className="py-2.5 px-2 text-right"><input aria-label="Price" type="number" value={r.price} onChange={(e) => patchRow(i, { price: Number(e.target.value) })} className="h-8 w-20 rounded-lg border border-neutral-200 px-2 text-right text-xs font-bold" /></td>
                      <td className="py-2.5 px-2 text-right"><input aria-label="MRP" type="number" value={r.mrp} onChange={(e) => patchRow(i, { mrp: Number(e.target.value) })} className="h-8 w-20 rounded-lg border border-neutral-200 px-2 text-right text-xs font-bold" /></td>
                      <td className="py-2.5 px-2 text-right"><input aria-label="Member price" type="number" value={r.memberPrice} onChange={(e) => patchRow(i, { memberPrice: e.target.value === "" ? "" : Number(e.target.value) })} className="h-8 w-20 rounded-lg border border-neutral-200 px-2 text-right text-xs font-bold" /></td>
                      <td className="py-2.5 px-2 text-right font-bold text-neutral-700" title="Stock is managed in the warehouse">{r.available}</td>
                      <td className="py-2.5 px-2 text-center">
                        {r.isNew ? <span className="text-neutral-300">—</span> : (
                          <button type="button" onClick={() => void showHistory(r.skuCode)} className="text-[11px] font-bold text-emerald-700 hover:underline">View</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {history && (
              <div data-testid="price-history" className="rounded-xl border border-neutral-200 bg-neutral-50 p-3 text-[11px]">
                <p className="mb-1 font-bold text-neutral-700">Price history · {history.sku}</p>
                {history.rows.map((h, i) => (
                  <p key={i} className="font-mono text-neutral-600">
                    ₹{h.price} (MRP ₹{h.mrp}{h.memberPrice ? `, member ₹${h.memberPrice}` : ""}) · from {new Date(h.effectiveFrom).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}{h.effectiveTo ? ` to ${new Date(h.effectiveTo).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}` : " · current"}
                  </p>
                ))}
              </div>
            )}
          </div>
          </>
          ) : (
          <>
          {/* Variants Matrix */}
          <div className="rounded-2xl border border-neutral-200/80 bg-white p-6 shadow-2xs space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-neutral-900 uppercase tracking-wider">Variants & options</h2>
              <button
                type="button"
                onClick={addVariant}
                className="text-xs font-bold text-emerald-700 hover:underline flex items-center gap-1 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add variant</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-neutral-200 text-neutral-400 font-bold uppercase text-[10px]">
                    <th className="py-2 px-2">Option / Colour</th>
                    <th className="py-2 px-2">SKU</th>
                    <th className="py-2 px-2 text-right">Price (₹)</th>
                    <th className="py-2 px-2 text-right">Stock</th>
                    <th className="py-2 px-2 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {variants.map((v, idx) => (
                    <tr key={idx}>
                      <td className="py-2.5 px-2">
                        <input
                          type="text"
                          value={v.color || v.size || ""}
                          onChange={(e) => {
                            const updated = [...variants];
                            updated[idx].color = e.target.value;
                            setVariants(updated);
                          }}
                          className="h-8 rounded-lg border border-neutral-200 px-2 text-xs font-medium"
                        />
                      </td>
                      <td className="py-2.5 px-2">
                        <input
                          type="text"
                          value={v.sku}
                          onChange={(e) => {
                            const updated = [...variants];
                            updated[idx].sku = e.target.value;
                            setVariants(updated);
                          }}
                          className="h-8 rounded-lg border border-neutral-200 px-2 font-mono text-[11px]"
                        />
                      </td>
                      <td className="py-2.5 px-2 text-right">
                        <input
                          type="number"
                          value={v.price}
                          onChange={(e) => {
                            const updated = [...variants];
                            updated[idx].price = Number(e.target.value);
                            setVariants(updated);
                          }}
                          className="h-8 w-20 rounded-lg border border-neutral-200 px-2 text-right text-xs font-bold"
                        />
                      </td>
                      <td className="py-2.5 px-2 text-right">
                        <input
                          type="number"
                          value={v.stock}
                          onChange={(e) => {
                            const updated = [...variants];
                            updated[idx].stock = Number(e.target.value);
                            setVariants(updated);
                          }}
                          className="h-8 w-20 rounded-lg border border-neutral-200 px-2 text-right text-xs font-bold"
                        />
                      </td>
                      <td className="py-2.5 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => removeVariant(idx)}
                          className="text-neutral-400 hover:text-rose-600 transition"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          {productCode && !isNew && <CompatibilityGrid productCode={productCode} />}
          </>
          )}
        </div>

        {/* Right Column: Pricing, Inventory, Fulfillment, Compliance */}
        <div className="space-y-6">
          {/* Availability & Fulfilment */}
          <div className="rounded-2xl border border-neutral-200/80 bg-white p-5 shadow-2xs space-y-3">
            <h3 className="text-xs font-bold text-neutral-900 uppercase tracking-wider">Availability & fulfilment</h3>
            <div className="space-y-2 text-xs">
              <div className="flex items-center gap-2 p-2.5 rounded-xl bg-neutral-50 border border-neutral-200/60">
                <Truck className="h-4 w-4 text-emerald-700 shrink-0" />
                <div>
                  <p className="font-bold text-neutral-800">Home delivery eligible</p>
                  <p className="text-[11px] text-neutral-500">Available for standard & express delivery</p>
                </div>
              </div>
              <div className="flex items-center gap-2 p-2.5 rounded-xl bg-neutral-50 border border-neutral-200/60">
                <RotateCcw className="h-4 w-4 text-emerald-700 shrink-0" />
                <div>
                  <p className="font-bold text-neutral-800">Return window: 30 days</p>
                  <p className="text-[11px] text-neutral-500">Doorstep return pickup in original condition</p>
                </div>
              </div>
              <div className="pt-2 border-t border-neutral-100 space-y-1.5">
                <p className="font-bold text-neutral-800">Handling &amp; split-shipment tags</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {["heavy", "two_person", "restricted_flammable", "heat_sensitive", "leak_prone"].map((tag) => {
                    const checked = handlingTags.includes(tag);
                    return (
                      <label key={tag} className="flex items-center gap-1.5 text-[11px] text-neutral-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setHandlingTags((prev) =>
                              e.target.checked ? [...prev, tag] : prev.filter((t) => t !== tag)
                            )
                          }
                        />
                        <span>{tag.replace(/_/g, " ")}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Pricing & Tax */}
          <div className="rounded-2xl border border-neutral-200/80 bg-white p-5 shadow-2xs space-y-4">
            <h3 className="text-xs font-bold text-neutral-900 uppercase tracking-wider">Pricing & tax</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-neutral-600 mb-1">Price (₹)</label>
                <input
                  type="number"
                  value={backend ? (skuRows[0]?.price ?? 0) : price}
                  onChange={(e) => (backend ? patchRow(0, { price: Number(e.target.value) }) : setPrice(Number(e.target.value)))}
                  className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-bold text-neutral-900"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-neutral-600 mb-1">Compare at (₹)</label>
                <input
                  type="number"
                  value={backend ? (skuRows[0]?.mrp ?? 0) : comparePrice}
                  onChange={(e) => (backend ? patchRow(0, { mrp: Number(e.target.value) }) : setComparePrice(Number(e.target.value)))}
                  className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-medium text-neutral-500"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-neutral-600 mb-1">Tax category</label>
              <select className="h-10 w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 text-xs font-bold text-neutral-800">
                <option>Standard Rate (18% GST)</option>
                <option>Reduced Rate (5% GST - Staples)</option>
                <option>Exempt (0% GST - Fresh Produce)</option>
              </select>
            </div>
          </div>

          {/* Stock Summary */}
          <div className="rounded-2xl border border-neutral-200/80 bg-white p-5 shadow-2xs space-y-4">
            <h3 className="text-xs font-bold text-neutral-900 uppercase tracking-wider">Stock summary</h3>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-neutral-50 p-2 border border-neutral-200/60">
                <span className="text-[10px] text-neutral-500 font-semibold block">Total</span>
                <span className="font-display font-black text-lg text-neutral-900">{totalStock}</span>
              </div>
              <div className="rounded-xl bg-emerald-50 p-2 border border-emerald-200/60">
                <span className="text-[10px] text-emerald-700 font-semibold block">In stock</span>
                <span className="font-display font-black text-lg text-emerald-800">{totalStock}</span>
              </div>
              <div className="rounded-xl bg-neutral-50 p-2 border border-neutral-200/60">
                <span className="text-[10px] text-neutral-500 font-semibold block">Out</span>
                <span className="font-display font-black text-lg text-neutral-400">0</span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-neutral-600 mb-1">Low stock threshold</label>
              <input
                type="number"
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
                className="h-10 w-full rounded-xl border border-neutral-200 px-3 text-xs font-bold text-neutral-900"
              />
              <p className="mt-1 text-[11px] text-neutral-400">
                Trigger replenishment alert when stock drops below this number.
              </p>
            </div>
          </div>

          {/* Compliance Checklist */}
          <div className="rounded-2xl border border-neutral-200/80 bg-white p-5 shadow-2xs space-y-3">
            <h3 className="text-xs font-bold text-neutral-900 uppercase tracking-wider">Product compliance</h3>
            <div className="space-y-2 text-xs">
              {[
                { key: "standards", label: "Meets safety and quality standards" },
                { key: "nonHazardous", label: "No hazardous materials contained" },
                { key: "packaging", label: "Packaging complies with regulations" },
              ].map((item) => (
                <label key={item.key} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={compliance[item.key as keyof typeof compliance]}
                    onChange={(e) =>
                      setCompliance((prev) => ({ ...prev, [item.key]: e.target.checked }))
                    }
                    className="rounded border-neutral-300 text-emerald-700 focus:ring-emerald-700"
                  />
                  <span className="text-neutral-700 font-medium">{item.label}</span>
                </label>
              ))}
            </div>
            <div className="pt-2 border-t border-neutral-100 flex items-center gap-1.5 text-[11px] text-emerald-700 font-semibold">
              <ShieldCheck className="h-4 w-4" />
              <span>All compliance documentation verified.</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
