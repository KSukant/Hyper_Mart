import { FACE_OVAL_INDICES } from "./regions";
import type { LandmarkPoint, LightReport } from "./types";

/**
 * Samples luminance inside the face oval to detect dim or strongly uneven lighting.
 * Pure in-browser pixel analysis; nothing leaves the device.
 */
export function analyzeFaceLight(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  landmarks: LandmarkPoint[],
  minLuma = 0.28,
  unevenLightPct = 40
): LightReport {
  if (landmarks.length < 400 || width <= 0 || height <= 0) {
    return { luma: 0.5, unevenPct: 0, status: "ok", message: null };
  }

  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (const idx of FACE_OVAL_INDICES) {
    const p = landmarks[idx];
    if (!p) continue;
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  const x0 = Math.max(0, Math.floor(minX * width));
  const y0 = Math.max(0, Math.floor(minY * height));
  const w = Math.max(4, Math.min(width - x0, Math.floor((maxX - minX) * width)));
  const h = Math.max(4, Math.min(height - y0, Math.floor((maxY - minY) * height)));

  const img = ctx.getImageData(x0, y0, w, h).data;
  let sumLeft = 0;
  let countLeft = 0;
  let sumRight = 0;
  let countRight = 0;
  const halfW = w / 2;

  // Stride by 4 pixels for fast sampling
  for (let y = 0; y < h; y += 4) {
    for (let x = 0; x < w; x += 4) {
      const off = (y * w + x) * 4;
      const r = img[off] / 255;
      const g = img[off + 1] / 255;
      const b = img[off + 2] / 255;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      if (x < halfW) {
        sumLeft += luma;
        countLeft++;
      } else {
        sumRight += luma;
        countRight++;
      }
    }
  }

  const avgLeft = countLeft > 0 ? sumLeft / countLeft : 0.5;
  const avgRight = countRight > 0 ? sumRight / countRight : 0.5;
  const meanLuma = (avgLeft + avgRight) / 2;
  const maxSide = Math.max(avgLeft, avgRight, 0.001);
  const uneven = (Math.abs(avgLeft - avgRight) / maxSide) * 100;

  if (meanLuma < minLuma) {
    return {
      luma: meanLuma,
      unevenPct: uneven,
      status: "dim",
      message: "Move to better light — face a window or a lamp.",
    };
  }
  if (uneven > unevenLightPct) {
    return {
      luma: meanLuma,
      unevenPct: uneven,
      status: "uneven",
      message: "Light is coming from one side; colours may look uneven.",
    };
  }
  return { luma: meanLuma, unevenPct: uneven, status: "ok", message: null };
}
