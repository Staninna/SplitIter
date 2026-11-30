// PNG helpers on pngjs and pixelmatch: crop, pad, side by side, diff.

import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

export const read = (buf: Uint8Array): PNG => PNG.sync.read(Buffer.from(buf));
export const write = (png: PNG): Buffer => PNG.sync.write(png);

export function crop(src: PNG, x: number, y: number, w: number, h: number): PNG {
  const out = new PNG({ width: w, height: h });
  for (let row = 0; row < h; row++) {
    const from = ((y + row) * src.width + x) * 4;
    src.data.copy(out.data, row * w * 4, from, from + w * 4);
  }
  return out;
}

/** `src` on a canvas of w by h, top left, the rest filled with magenta so missing area shows. */
function pad(src: PNG, w: number, h: number): PNG {
  const out = new PNG({ width: w, height: h });
  for (let i = 0; i < out.data.length; i += 4) out.data.set([255, 0, 255, 255], i);
  for (let row = 0; row < Math.min(h, src.height); row++) {
    const n = Math.min(w, src.width) * 4;
    src.data.copy(out.data, row * w * 4, row * src.width * 4, row * src.width * 4 + n);
  }
  return out;
}

export function sideBySide(a: PNG, b: PNG, gap = 24): PNG {
  const h = Math.max(a.height, b.height);
  const out = new PNG({ width: a.width + gap + b.width, height: h });
  for (let i = 0; i < out.data.length; i += 4) out.data.set([128, 128, 128, 255], i);
  for (const [img, x0] of [[a, 0], [b, a.width + gap]] as [PNG, number][]) {
    for (let row = 0; row < img.height; row++) img.data.copy(out.data, (row * out.width + x0) * 4, row * img.width * 4, (row + 1) * img.width * 4);
  }
  return out;
}

/** Mismatch as a share of all pixels (0 to 100), and the diff image. Sizes may differ. */
export function diff(a: PNG, b: PNG, threshold = 0.1): { percent: number; image: PNG } {
  const w = Math.max(a.width, b.width);
  const h = Math.max(a.height, b.height);
  const pa = pad(a, w, h);
  const pb = pad(b, w, h);
  const image = new PNG({ width: w, height: h });
  const n = pixelmatch(pa.data, pb.data, image.data, w, h, { threshold, alpha: 0.2 });
  return { percent: (100 * n) / (w * h), image };
}

/** Pixels that differ between two same-size captures; for waiting until a screen stops moving. */
export function changed(a: PNG, b: PNG): number {
  if (a.width !== b.width || a.height !== b.height) return Infinity;
  return pixelmatch(a.data, b.data, null, a.width, a.height, { threshold: 0.05 });
}
