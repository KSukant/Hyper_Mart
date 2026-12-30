/**
 * MediaPipe FaceLandmarker loader & detector.
 * Privacy: runs 100% in-browser using self-hosted WASM + model assets.
 * Never transmits camera frames, selfies, or landmarks over the network.
 */

import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import type { LandmarkPoint } from "./types";

const IS_E2E_FAKE_LANDMARKS =
  !import.meta.env.PROD &&
  import.meta.env.VITE_E2E_TRYON_FAKE_LANDMARKS === "true";

function makeFakeLandmarks(): LandmarkPoint[] {
  // 478 normalized canonical points centered on a neutral front-facing portrait
  const pts: LandmarkPoint[] = Array.from({ length: 478 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
  }));
  const setPoly = (indices: number[], cx: number, cy: number, rx: number, ry: number) => {
    indices.forEach((idx, i) => {
      const ang = (i / indices.length) * Math.PI * 2;
      pts[idx] = { x: cx + Math.cos(ang) * rx, y: cy + Math.sin(ang) * ry, z: 0 };
    });
  };
  setPoly(
    [
      10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379,
      378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127,
      162, 21, 54, 103, 67, 109,
    ],
    0.5,
    0.5,
    0.18,
    0.26
  );
  setPoly(
    [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185],
    0.5,
    0.64,
    0.065,
    0.025
  );
  setPoly(
    [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191],
    0.5,
    0.64,
    0.04,
    0.01
  );
  setPoly([33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246], 0.42, 0.44, 0.03, 0.014);
  setPoly([362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398], 0.58, 0.44, 0.03, 0.014);
  pts[116] = { x: 0.39, y: 0.54, z: 0 };
  pts[345] = { x: 0.61, y: 0.54, z: 0 };
  pts[205] = { x: 0.44, y: 0.56, z: 0 };
  pts[425] = { x: 0.56, y: 0.56, z: 0 };
  pts[234] = { x: 0.32, y: 0.5, z: 0 };
  pts[454] = { x: 0.68, y: 0.5, z: 0 };
  return pts;
}

export class TryOnLandmarker {
  private instance: FaceLandmarker | null = null;
  private mode: "VIDEO" | "IMAGE" = "VIDEO";

  async init(
    mode: "VIDEO" | "IMAGE",
    onProgress?: (pct: number) => void
  ): Promise<void> {
    if (IS_E2E_FAKE_LANDMARKS) {
      onProgress?.(100);
      this.mode = mode;
      return;
    }
    if (this.instance) {
      if (this.mode !== mode) {
        await this.instance.setOptions({ runningMode: mode });
        this.mode = mode;
      }
      onProgress?.(100);
      return;
    }

    onProgress?.(15);
    const t0 = performance.now();
    const { FilesetResolver, FaceLandmarker } = await import(
      "@mediapipe/tasks-vision"
    );
    onProgress?.(45);
    const vision = await FilesetResolver.forVisionTasks("/mediapipe/wasm");
    onProgress?.(70);

    try {
      this.instance = await FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: "/models/face_landmarker.task",
          delegate: "GPU",
        },
        runningMode: mode,
        numFaces: 1,
      });
    } catch {
      this.instance = await FaceLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath: "/models/face_landmarker.task",
          delegate: "CPU",
        },
        runningMode: mode,
        numFaces: 1,
      });
    }
    this.mode = mode;
    onProgress?.(100);
    if (import.meta.env.DEV) {
      console.info(
        `[tryon] MediaPipe FaceLandmarker ready in ${Math.round(performance.now() - t0)} ms`
      );
    }
  }

  detectVideo(video: HTMLVideoElement, timestampMs: number): LandmarkPoint[] | null {
    if (IS_E2E_FAKE_LANDMARKS) return makeFakeLandmarks();
    if (!this.instance) return null;
    const res = this.instance.detectForVideo(video, timestampMs);
    const face = res.faceLandmarks?.[0];
    return face ? face.map((p) => ({ x: p.x, y: p.y, z: p.z })) : null;
  }

  detectImage(img: HTMLImageElement | HTMLCanvasElement): LandmarkPoint[] | null {
    if (IS_E2E_FAKE_LANDMARKS) return makeFakeLandmarks();
    if (!this.instance) return null;
    const res = this.instance.detect(img);
    const face = res.faceLandmarks?.[0];
    return face ? face.map((p) => ({ x: p.x, y: p.y, z: p.z })) : null;
  }

  dispose() {
    this.instance?.close();
    this.instance = null;
  }
}
