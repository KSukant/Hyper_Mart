export type TryOnArea = "lips" | "lip_liner" | "cheeks" | "eyelids" | "face_base";

export type TryOnFinish =
  | "matte"
  | "satin"
  | "gloss"
  | "sheer"
  | "dewy"
  | "natural"
  | "shimmer"
  | "metallic";

export type AmountIndex = 0 | 1 | 2;

export interface LandmarkPoint {
  x: number;
  y: number;
  z?: number;
}

export interface TryOnSkuItem {
  skuId: string;
  skuCode: string;
  variantKey: string;
  productCode: string;
  productSlug: string;
  productName: string;
  brand: string;
  shadeName: string;
  shadeHex: string;
  shadeFamily: string | null;
  undertone: string | null;
  finish: TryOnFinish;
  area: TryOnArea;
  coveragePct: number;
  amountLevels: [number, number, number];
  pricePaise: number;
  mrpPaise: number;
  inStock: boolean;
  available: number;
  image: string;
}

export interface LookLayer {
  sku: TryOnSkuItem;
  amountIdx: AmountIndex;
}

export type LookSelection = Partial<Record<TryOnArea, LookLayer>>;

export interface LightReport {
  luma: number;
  unevenPct: number;
  status: "ok" | "dim" | "uneven";
  message: string | null;
}

export interface TryOnConfig {
  enabled: boolean;
  minLuma: number;
  unevenLightPct: number;
  selfieMaxMb: number;
}
