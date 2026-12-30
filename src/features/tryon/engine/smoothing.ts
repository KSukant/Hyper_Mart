import type { LandmarkPoint } from "./types";

class LowPassFilter {
  private y = 0;
  private initialized = false;

  filter(value: number, alpha: number): number {
    if (!this.initialized) {
      this.y = value;
      this.initialized = true;
      return value;
    }
    this.y = alpha * value + (1 - alpha) * this.y;
    return this.y;
  }

  reset() {
    this.initialized = false;
  }
}

/** One-Euro filter for smooth, low-latency facial landmark tracking. */
class OneEuroScalar {
  private xFilter = new LowPassFilter();
  private dxFilter = new LowPassFilter();
  private lastT = 0;
  private lastX = 0;
  private hasLast = false;

  constructor(
    private readonly minCutoff = 1.6,
    private readonly beta = 0.04,
    private readonly dCutoff = 1.0
  ) {}

  private alpha(cutoff: number, dt: number): number {
    const tau = 1.0 / (2 * Math.PI * cutoff);
    return 1.0 / (1.0 + tau / Math.max(dt, 1e-4));
  }

  filter(x: number, tSec: number): number {
    if (!this.hasLast) {
      this.hasLast = true;
      this.lastT = tSec;
      this.lastX = x;
      this.xFilter.filter(x, 1);
      this.dxFilter.filter(0, 1);
      return x;
    }
    const dt = Math.max(1e-4, tSec - this.lastT);
    const dx = (x - this.lastX) / dt;
    const edx = this.dxFilter.filter(dx, this.alpha(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const out = this.xFilter.filter(x, this.alpha(cutoff, dt));
    this.lastT = tSec;
    this.lastX = out;
    return out;
  }

  reset() {
    this.hasLast = false;
    this.xFilter.reset();
    this.dxFilter.reset();
  }
}

export class LandmarkSmoother {
  private filters: Array<{ x: OneEuroScalar; y: OneEuroScalar }> = [];

  smooth(points: LandmarkPoint[], timestampMs: number): LandmarkPoint[] {
    const tSec = timestampMs / 1000;
    if (this.filters.length !== points.length) {
      this.filters = points.map(() => ({
        x: new OneEuroScalar(),
        y: new OneEuroScalar(),
      }));
    }
    return points.map((p, i) => ({
      x: this.filters[i].x.filter(p.x, tSec),
      y: this.filters[i].y.filter(p.y, tSec),
      z: p.z,
    }));
  }

  reset() {
    for (const f of this.filters) {
      f.x.reset();
      f.y.reset();
    }
  }
}
