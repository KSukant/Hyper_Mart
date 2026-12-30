import fs from "node:fs";
import path from "node:path";

const src = path.resolve("node_modules/@mediapipe/tasks-vision/wasm");
const dest = path.resolve("public/mediapipe/wasm");

if (fs.existsSync(src)) {
  fs.mkdirSync(dest, { recursive: true });
  for (const file of fs.readdirSync(src)) {
    fs.copyFileSync(path.join(src, file), path.join(dest, file));
  }
  console.log("Copied MediaPipe WASM files to public/mediapipe/wasm");
} else {
  console.warn("MediaPipe wasm directory not found; skipping copy.");
}
