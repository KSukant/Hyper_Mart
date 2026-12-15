#!/usr/bin/env node
/**
 * One-off image optimiser: converts the large PNG/JPG photos that pages actually
 * show into WebP at the largest size they are displayed. Originals are kept, so
 * old URLs still work; code references point at the new .webp files.
 *
 *   node scripts/optimize-images.mjs          # convert (skips up-to-date outputs)
 *   node scripts/optimize-images.mjs --force  # convert everything again
 *
 * Prints a before/after table.
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const PUBLIC = path.resolve("public");
const force = process.argv.includes("--force");

/** [source, output, max width (px), max height (px) | null, quality] */
const JOBS = [
  // Home hero bag: shown up to 840 CSS px wide; native 1152 covers 1.4x DPR.
  ["hero-bag-ultra-hd.png", "hero-bag-ultra-hd.webp", 1152, null, 80],
  // Deal stages: shown in cards up to ~520 px wide.
  ...[1, 2, 3, 4].map((n) => [`deal-stage-clean-${n}.png`, `deal-stage-clean-${n}.webp`, 900, null, 78]),
  // Department panels and their product cut-outs.
  ...[1, 2, 3, 4].map((n) => [`dept-panel-standalone-${n}.png`, `dept-panel-standalone-${n}.webp`, 656, null, 80]),
  ...["food", "fashion", "electronics", "beauty"].map((d) => [`dept-${d}-hd.png`, `dept-${d}-hd.webp`, 410, null, 82]),
  // Landing page (/) background and portal cards.
  ["landing/hero-store.jpg", "landing/hero-store.webp", 1200, null, 72],
  ...["customer", "admin", "operations", "warehouse", "delivery", "support", "finance"].flatMap((p) => [
    [`landing/card-${p}.jpg`, `landing/card-${p}.webp`, 900, null, 74],
    [`landing/portal-${p}.jpg`, `landing/portal-${p}.webp`, 900, null, 74],
  ]),
  ["bag-clean.png", "bag-clean.webp", 625, null, 80],
  // Logos are drawn 30–75 px tall; 2x DPR => 160 px tall is plenty.
  ["logo/hypermart-compact.png", "logo/hypermart-compact-sm.webp", null, 112, 86],
  ["logo/hypermart-horizontal.png", "logo/hypermart-horizontal-sm.webp", null, 112, 86],
  ["logo/hypermart-mark.png", "logo/hypermart-mark-sm.webp", null, 128, 86],
  ["logo/hypermart-logo.png", "logo/hypermart-logo-sm.webp", null, 160, 86],
];

const kb = (n) => `${Math.round(n / 1024)} KB`.padStart(8);
let before = 0;
let after = 0;

for (const [src, out, maxW, maxH, quality] of JOBS) {
  const from = path.join(PUBLIC, src);
  const to = path.join(PUBLIC, out);
  if (!fs.existsSync(from)) {
    console.warn(`skip (missing): ${src}`);
    continue;
  }
  const fresh = fs.existsSync(to) && fs.statSync(to).mtimeMs >= fs.statSync(from).mtimeMs;
  if (force || !fresh) {
    await sharp(from)
      .resize({ width: maxW ?? undefined, height: maxH ?? undefined, fit: "inside", withoutEnlargement: true })
      .webp({ quality, alphaQuality: 90, effort: 5, smartSubsample: true })
      .toFile(to);
  }
  const a = fs.statSync(from).size;
  const b = fs.statSync(to).size;
  before += a;
  after += b;
  console.log(`${kb(a)} → ${kb(b)}  ${src} → ${out}`);
}
console.log(`\nTotal ${kb(before)} → ${kb(after)} (${Math.round((1 - after / before) * 100)}% smaller)`);
