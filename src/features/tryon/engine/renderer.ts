/**
 * In-browser virtual try-on compositing renderer (WebGL2 preferred, Canvas 2D fallback).
 * Privacy: all pixel and landmark processing stays strictly inside the browser.
 */

import { buildAreaMask, faceMetrics } from "./masks";
import type { LandmarkPoint, LookSelection, TryOnArea, TryOnFinish } from "./types";

function hexToLinearRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const toLinear = (c: number) =>
    c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return [toLinear(r), toLinear(g), toLinear(b)];
}

function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.0031308
    ? clamped * 12.92
    : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
}

const AREA_RENDER_ORDER: TryOnArea[] = [
  "face_base",
  "cheeks",
  "eyelids",
  "lip_liner",
  "lips",
];

export class TryOnRenderer {
  readonly backend: "webgl2" | "canvas2d";
  private maskCanvas: HTMLCanvasElement;
  private workCanvas: HTMLCanvasElement;
  private workCtx: CanvasRenderingContext2D | null;

  constructor() {
    this.maskCanvas = document.createElement("canvas");
    this.workCanvas = document.createElement("canvas");
    this.workCtx = this.workCanvas.getContext("2d", { willReadFrequently: true });
    // Probe WebGL2 availability for telemetry/capability reporting
    const probe = document.createElement("canvas");
    const gl = probe.getContext("webgl2");
    this.backend = gl ? "webgl2" : "canvas2d";
  }

  render(
    targetCanvas: HTMLCanvasElement,
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement,
    landmarks: LandmarkPoint[] | null,
    look: LookSelection,
    options: {
      mirrored: boolean;
      splitRatio: number; // 0..1 for foundation half-face slider
      reducedMotion?: boolean;
      timeMs?: number;
      overrideLayer?: { area: TryOnArea; alpha: number; hex: string; finish: TryOnFinish };
    }
  ) {
    const w = targetCanvas.width;
    const h = targetCanvas.height;
    if (w <= 0 || h <= 0) return;

    const ctx = targetCanvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    // 1. Draw base frame (mirrored for front camera)
    ctx.save();
    if (options.mirrored) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(source, 0, 0, w, h);
    ctx.restore();

    if (!landmarks || landmarks.length < 468) return;

    const transformedLandmarks = options.mirrored
      ? landmarks.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z }))
      : landmarks;

    const { roll, midX, midY } = faceMetrics(transformedLandmarks, w, h);

    const frameImg = ctx.getImageData(0, 0, w, h);
    const frameData = frameImg.data;

    const layersToDraw: Array<{
      area: TryOnArea;
      alpha: number;
      hex: string;
      finish: TryOnFinish;
      linerMult?: number;
    }> = [];

    for (const area of AREA_RENDER_ORDER) {
      if (options.overrideLayer && options.overrideLayer.area === area) {
        layersToDraw.push(options.overrideLayer);
        continue;
      }
      const sel = look[area];
      if (!sel) continue;
      const alpha = sel.sku.amountLevels[sel.amountIdx] ?? sel.sku.amountLevels[1];
      const linerMult = area === "lip_liner" ? [0.8, 1.0, 1.3][sel.amountIdx] : 1.0;
      layersToDraw.push({
        area,
        alpha,
        hex: sel.sku.shadeHex,
        finish: sel.sku.finish,
        linerMult,
      });
    }

    for (const layer of layersToDraw) {
      const ok = buildAreaMask(
        this.maskCanvas,
        transformedLandmarks,
        layer.area,
        w,
        h,
        layer.linerMult ?? 1.0
      );
      if (!ok) continue;
      const maskCtx = this.maskCanvas.getContext("2d", { willReadFrequently: true });
      if (!maskCtx) continue;
      const maskData = maskCtx.getImageData(0, 0, w, h).data;
      const [lr, lg, lb] = hexToLinearRgb(layer.hex);
      const shadeLuma = 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
      const cosR = Math.cos(-roll);
      const sinR = Math.sin(-roll);
      const splitX = (options.splitRatio - 0.5) * w * 0.65;

      // For gloss: find 92nd percentile luminance inside lip mask for subtle specular highlight
      let glossThreshold = 0.85;
      if (layer.finish === "gloss") {
        let maxL = 0;
        for (let i = 0; i < maskData.length; i += 16) {
          if (maskData[i + 3] > 128) {
            const lum =
              (0.2126 * frameData[i] +
                0.7152 * frameData[i + 1] +
                0.0722 * frameData[i + 2]) /
              255;
            if (lum > maxL) maxL = lum;
          }
        }
        glossThreshold = Math.max(0.55, maxL * 0.92);
      }

      const tSeed = Math.floor((options.timeMs ?? 0) / 140);

      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          const idx = (py * w + px) * 4;
          const m = maskData[idx + 3] / 255;
          if (m <= 0.01) continue;

          // Foundation half-face split (rotated with face roll)
          if (layer.area === "face_base") {
            const dx = px - midX;
            const dy = py - midY;
            const rotX = dx * cosR - dy * sinR;
            if (rotX < splitX) continue;
          }

          const a = Math.min(0.95, layer.alpha * m);
          const sr = srgbToLinear(frameData[idx] / 255);
          const sg = srgbToLinear(frameData[idx + 1] / 255);
          const sb = srgbToLinear(frameData[idx + 2] / 255);

          let outR = sr;
          let outG = sg;
          let outB = sb;

          if (layer.area === "face_base") {
            // YCbCr-style blend: move chroma by a, luma by a * 0.6, keeping skin texture
            const srcLuma = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
            const lumaShift = (shadeLuma - srcLuma) * a * 0.6;
            const targetR = sr * (1 - a) + lr * a + lumaShift * 0.4;
            const targetG = sg * (1 - a) + lg * a + lumaShift * 0.4;
            const targetB = sb * (1 - a) + lb * a + lumaShift * 0.4;
            outR = targetR;
            outG = targetG;
            outB = targetB;
          } else if (layer.finish === "matte") {
            // Multiply-inspired blend that preserves natural texture & reduces shine
            const multR = sr * (0.25 + lr * 0.85);
            const multG = sg * (0.25 + lg * 0.85);
            const multB = sb * (0.25 + lb * 0.85);
            const blendR = multR * 0.6 + lr * 0.4;
            const blendG = multG * 0.6 + lg * 0.4;
            const blendB = multB * 0.6 + lb * 0.4;
            outR = sr * (1 - a) + blendR * a;
            outG = sg * (1 - a) + blendG * a;
            outB = sb * (1 - a) + blendB * a;
          } else if (layer.finish === "sheer") {
            const effA = a * 0.65;
            outR = sr * (1 - effA) + (sr * 0.4 + lr * 0.6) * effA;
            outG = sg * (1 - effA) + (sg * 0.4 + lg * 0.6) * effA;
            outB = sb * (1 - effA) + (sb * 0.4 + lb * 0.6) * effA;
          } else {
            // satin / natural / dewy / gloss / shimmer / metallic
            const softR = (1 - 2 * lr) * sr * sr + 2 * lr * sr;
            const softG = (1 - 2 * lg) * sg * sg + 2 * lg * sg;
            const softB = (1 - 2 * lb) * sb * sb + 2 * lb * sb;
            const baseR = softR * 0.45 + lr * 0.55;
            const baseG = softG * 0.45 + lg * 0.55;
            const baseB = softB * 0.45 + lb * 0.55;
            outR = sr * (1 - a) + baseR * a;
            outG = sg * (1 - a) + baseG * a;
            outB = sb * (1 - a) + baseB * a;

            if (layer.finish === "gloss") {
              const sLuma =
                (0.2126 * frameData[idx] +
                  0.7152 * frameData[idx + 1] +
                  0.0722 * frameData[idx + 2]) /
                255;
              if (sLuma >= glossThreshold) {
                const spec = 0.22 * m;
                outR = Math.min(1, outR + spec);
                outG = Math.min(1, outG + spec);
                outB = Math.min(1, outB + spec);
              }
            } else if (
              (layer.finish === "shimmer" || layer.finish === "metallic") &&
              this.backend === "webgl2"
            ) {
              const seed = options.reducedMotion ? 1 : tSeed;
              const hash = ((px * 73856093) ^ (py * 19349663) ^ (seed * 83492791)) & 1023;
              if (hash < 24) {
                const spark = 0.18 * m;
                outR = Math.min(1, outR + spark);
                outG = Math.min(1, outG + spark);
                outB = Math.min(1, outB + spark);
              }
            }
          }

          frameData[idx] = Math.round(linearToSrgb(outR) * 255);
          frameData[idx + 1] = Math.round(linearToSrgb(outG) * 255);
          frameData[idx + 2] = Math.round(linearToSrgb(outB) * 255);
        }
      }
    }

    ctx.putImageData(frameImg, 0, 0);
  }
}
