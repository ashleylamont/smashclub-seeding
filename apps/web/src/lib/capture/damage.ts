import { corner, pixel, type Side } from './captureFrame';

// 5 × 7 ink coverage per numeral, from tools/capture-rehearsal/damage.py.
// A large error or narrow margin is a missed sample, never a reading of zero.
const templates = [
  '04993297886906987078960968879349940',
  '01697589968999404992059900797009950',
  '03895197890428802893297206976289980',
  '04895186880148603993022967869548860',
  '00398018970679648395799995679600590',
  '19998297654987259796110968879349950',
  '05895396767955199895961968869238840',
  '79999789960296007910395006920098000',
  '04884196791978729995782878859538950',
  '04883396885906959898155866769359840',
].map((cells) => Array.from(cells, (n) => Number(n) / 9));

function recognize(coverage: Float32Array) {
  let best = Infinity,
    runnerUp = Infinity,
    result = 0;
  for (const [digit, pattern] of templates.entries()) {
    let error = 0;
    for (let i = 0; i < 35; i++) error += Math.abs(pattern[i] - coverage[i]);
    if (error < best) {
      runnerUp = best;
      best = error;
      result = digit;
    } else if (error < runnerUp) runnerUp = error;
  }
  return best <= 0.14 * 35 && runnerUp - best >= 0.04 * 35 ? result : null;
}

// Reject a partial number when the colour disagrees with its size.
function plausible(value: number, r: number, g: number, b: number) {
  if (value < 10) return Math.min(r, g, b) > 219;
  if (value < 100) return r >= 185 && Math.abs(g - Math.min(239, 280 - 2.7 * value)) < 38;
  return g < 42 && Math.abs(r - Math.max(147, 330 - value)) < 40;
}

const stride = 222; // 220×92 plus an empty one-pixel border around the mask.
const offsets = [-stride - 1, -stride, -stride + 1, -1, 1, stride - 1, stride, stride + 1];

export class DamageReader {
  private readonly mask = new Uint8Array(stride * 94);
  private readonly queue = new Uint16Array(stride * 94);

  private component(start: number) {
    const { mask, queue } = this;
    mask[start] = 0;
    queue[0] = start;
    let count = 1,
      left = stride,
      right = 0,
      top = 94,
      bottom = 0;
    for (let i = 0; i < count; i++) {
      const p = queue[i],
        x = p % stride,
        y = Math.floor(p / stride);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      for (const offset of offsets) {
        const q = p + offset;
        if (mask[q]) {
          queue[count++] = q;
          mask[q] = 0;
        }
      }
    }
    return { count, left, top, w: right - left + 1, h: bottom - top + 1 };
  }

  private glyph(count: number, left: number, top: number, w: number, h: number) {
    // Area-average a connected shape into 5 × 7 cells. A source pixel
    // can straddle two rows and columns, so split its ink proportionally.
    const coverage = new Float32Array(35);
    for (let i = 0; i < count; i++) {
      const p = this.queue[i];
      const x = ((p % stride) - left) * 5,
        y = (Math.floor(p / stride) - top) * 7;
      const col = Math.floor(x / w),
        row = Math.floor(y / h);
      const dx = Math.min(5, (col + 1) * w - x),
        dy = Math.min(7, (row + 1) * h - y);
      const k = 5 * row + col;
      coverage[k] += dx * dy;
      if (dx < 5) coverage[k + 1] += (5 - dx) * dy;
      if (dy < 7) coverage[k + 5] += dx * (7 - dy);
      if (dx < 5 && dy < 7) coverage[k + 6] += (5 - dx) * (7 - dy);
    }
    for (let i = 0; i < 35; i++) coverage[i] /= w * h;
    return recognize(coverage);
  }

  read(data: Uint8ClampedArray, side: Side) {
    const x0 = side * corner + 22;
    for (let y = 0; y < 92; y++) {
      let p = pixel(x0, y);
      for (let x = 1; x <= 220; x++, p += 4)
        this.mask[(y + 1) * stride + x] = data[p] > 102 ? 1 : 0;
    }
    const digits: number[] = [];
    let red = 0,
      green = 0,
      blue = 0;
    for (let start = stride; start < this.mask.length; start++) {
      if (!this.mask[start]) continue;
      const { count, left, top, w, h } = this.component(start);
      if (h < 54 || h > 70 || w < 26 || w > 54 || Math.abs(top - 1 + h / 2 - 45) > 5) continue;
      const centre = left - 1 + w / 2;
      const place = Math.round((132 - centre) / 50);
      if (place < 0 || place > 2 || Math.abs(centre - 132 + 50 * place) > 9) continue;
      const digit = this.glyph(count, left, top, w, h);
      if (digit == null || digits[place] != null) return null;
      digits[place] = digit;
      if (place === 0) {
        for (let i = 0; i < count; i++) {
          const j = this.queue[i];
          const p = pixel(x0 + (j % stride) - 1, Math.floor(j / stride) - 1);
          red += data[p];
          green += data[p + 1];
          blue += data[p + 2];
        }
        red /= count;
        green /= count;
        blue /= count;
      }
    }
    if (
      !digits.length ||
      digits[0] == null ||
      (digits.length === 3 && digits[1] == null) ||
      (digits.length > 1 && !digits.at(-1))
    )
      return null;
    const value = digits.reduce((n, digit, i) => n + digit * 10 ** i, 0);
    return plausible(value, red, green, blue) ? value : null;
  }
}
