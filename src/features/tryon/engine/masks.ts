import {
  FACE_OVAL_INDICES,
  INNER_LIP_INDICES,
  LEFT_CHEEK_ANCHORS,
  LEFT_EYEBROW_INDICES,
  LEFT_EYELID_BAND_INDICES,
  LEFT_EYE_INDICES,
  NOSE_NOSTRIL_INDICES,
  OUTER_LIP_INDICES,
  RIGHT_CHEEK_ANCHORS,
  RIGHT_EYEBROW_INDICES,
  RIGHT_EYELID_BAND_INDICES,
  RIGHT_EYE_INDICES,
} from "./regions";
import type { LandmarkPoint, TryOnArea } from "./types";

function drawContour(
  ctx: CanvasRenderingContext2D,
  landmarks: LandmarkPoint[],
  indices: number[],
  w: number,
  h: number
) {
  if (indices.length === 0) return;
  const p0 = landmarks[indices[0]];
  if (!p0) return;
  ctx.moveTo(p0.x * w, p0.y * h);
  for (let i = 1; i < indices.length; i++) {
    const p = landmarks[indices[i]];
    if (p) ctx.lineTo(p.x * w, p.y * h);
  }
  ctx.closePath();
}

export function faceMetrics(landmarks: LandmarkPoint[], w: number, h: number) {
  const left = landmarks[234];
  const right = landmarks[454];
  const leftEye = landmarks[33];
  const rightEye = landmarks[263];
  const faceWidth =
    left && right ? Math.hypot((right.x - left.x) * w, (right.y - left.y) * h) : w * 0.35;
  const roll =
    leftEye && rightEye
      ? Math.atan2((rightEye.y - leftEye.y) * h, (rightEye.x - leftEye.x) * w)
      : 0;
  const midX = left && right ? ((left.x + right.x) / 2) * w : w / 2;
  const top = landmarks[10];
  const bottom = landmarks[152];
  const midY = top && bottom ? ((top.y + bottom.y) / 2) * h : h / 2;
  return { faceWidth, roll, midX, midY };
}

/**
 * Builds an alpha mask canvas for a given beauty area from smoothed landmarks.
 * Soft edges are applied proportionally to face width (mandatory for blush & eyeshadow).
 */
export function buildAreaMask(
  maskCanvas: HTMLCanvasElement,
  landmarks: LandmarkPoint[],
  area: TryOnArea,
  w: number,
  h: number,
  linerWidthMult = 1.0
): boolean {
  if (landmarks.length < 468 || w <= 0 || h <= 0) return false;
  if (maskCanvas.width !== w) maskCanvas.width = w;
  if (maskCanvas.height !== h) maskCanvas.height = h;
  const ctx = maskCanvas.getContext("2d");
  if (!ctx) return false;

  ctx.clearRect(0, 0, w, h);
  const { faceWidth, roll } = faceMetrics(landmarks, w, h);
  const scale = Math.max(0.4, faceWidth / 220);

  if (area === "lips") {
    ctx.save();
    ctx.filter = `blur(${Math.max(1, 1.5 * scale)}px)`;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    drawContour(ctx, landmarks, OUTER_LIP_INDICES, w, h);
    drawContour(ctx, landmarks, INNER_LIP_INDICES, w, h);
    ctx.fill("evenodd");
    ctx.restore();
    return true;
  }

  if (area === "lip_liner") {
    ctx.save();
    ctx.filter = `blur(${Math.max(0.5, 0.8 * scale)}px)`;
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = Math.max(2, 2.5 * scale * linerWidthMult);
    ctx.lineJoin = "round";
    ctx.beginPath();
    drawContour(ctx, landmarks, OUTER_LIP_INDICES, w, h);
    ctx.stroke();
    ctx.restore();
    return true;
  }

  if (area === "cheeks") {
    ctx.save();
    ctx.filter = `blur(${Math.max(6, 12 * scale)}px)`;
    ctx.fillStyle = "#ffffff";
    for (const side of [LEFT_CHEEK_ANCHORS, RIGHT_CHEEK_ANCHORS]) {
      const cb = landmarks[side.cheekbone];
      const mc = landmarks[side.mouthCorner];
      const nw = landmarks[side.noseWing];
      if (!cb || !mc || !nw) continue;
      const cx = ((cb.x * 0.65 + nw.x * 0.2 + mc.x * 0.15)) * w;
      const cy = ((cb.y * 0.65 + nw.y * 0.2 + mc.y * 0.15)) * h;
      const rx = faceWidth * 0.14;
      const ry = faceWidth * 0.095;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, roll, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return true;
  }

  if (area === "eyelids") {
    const lEye = landmarks[33];
    const rEye = landmarks[263];
    if (!lEye || !rEye) return false;
    ctx.save();
    ctx.filter = `blur(${Math.max(3, 5.5 * scale)}px)`;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    drawContour(ctx, landmarks, LEFT_EYELID_BAND_INDICES, w, h);
    drawContour(ctx, landmarks, RIGHT_EYELID_BAND_INDICES, w, h);
    ctx.fill();
    // Exclude eye openings cleanly
    ctx.globalCompositeOperation = "destination-out";
    ctx.filter = "none";
    ctx.beginPath();
    drawContour(ctx, landmarks, LEFT_EYE_INDICES, w, h);
    drawContour(ctx, landmarks, RIGHT_EYE_INDICES, w, h);
    ctx.fill();
    ctx.restore();
    return true;
  }

  // face_base: face oval minus eyes, brows, lips, nostrils
  ctx.save();
  ctx.filter = `blur(${Math.max(6, 8 * scale)}px)`;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  drawContour(ctx, landmarks, FACE_OVAL_INDICES, w, h);
  ctx.fill();

  ctx.globalCompositeOperation = "destination-out";
  ctx.filter = `blur(${Math.max(2, 3 * scale)}px)`;
  ctx.beginPath();
  drawContour(ctx, landmarks, LEFT_EYE_INDICES, w, h);
  drawContour(ctx, landmarks, RIGHT_EYE_INDICES, w, h);
  drawContour(ctx, landmarks, LEFT_EYEBROW_INDICES, w, h);
  drawContour(ctx, landmarks, RIGHT_EYEBROW_INDICES, w, h);
  drawContour(ctx, landmarks, OUTER_LIP_INDICES, w, h);
  drawContour(ctx, landmarks, NOSE_NOSTRIL_INDICES, w, h);
  ctx.fill();
  ctx.restore();
  return true;
}
