import { corner, pixel, width, sides, type Side } from './captureFrame';

// Each three-stock HUD starts with three copies of a single icon. Use their
// centres as the template, so we never need a library of fighter costumes.
// See tools/capture-rehearsal/live_stocks.py for the offline calibration.
const size = 14;
const samples = size * size;
const pixels = samples * 3;
const spacing = 26;
type Pair<T> = [T, T];

function icon(data: Uint8ClampedArray, side: Side) {
  const result = new Uint8Array(pixels);
  let i = 0;
  for (let y = 133; y < 147; y++) {
    let p = pixel(side * corner + 9, y);
    for (let x = 0; x < size; x++, p += 4) {
      result[i++] = data[p];
      result[i++] = data[p + 1];
      result[i++] = data[p + 2];
    }
  }
  return result;
}

// Compare each 14px template under ±5px HUD motion. Most frames match
// in place. Reject mismatches early once the error budget is exhausted.
function visible(
  data: Uint8ClampedArray,
  template: Uint8Array,
  side: Side,
  slot: number,
  tolerance = 36,
) {
  const base = pixel(side * corner + 9 + spacing * slot, 133);
  const limit = tolerance * tolerance * pixels;
  function matches(at: number) {
    let error = 0,
      i = 0;
    for (let y = 0; y < size; y++, at += width * 4) {
      let p = at;
      for (let x = 0; x < size; x++, p += 4) {
        const r = template[i++] - data[p],
          g = template[i++] - data[p + 1],
          b = template[i++] - data[p + 2];
        error += r * r + g * g + b * b;
      }
      if (error > limit) return false;
    }
    return true;
  }
  if (matches(base)) return true;
  for (let y = -5; y <= 5; y++)
    for (let x = -5; x <= 5; x++) {
      if (matches(base + pixel(x, y))) return true;
    }
  return false;
}

// A finishing zoom can darken an icon just before a KO. Check that its
// shape has also disappeared before declaring the last stock gone.
function stillShaped(data: Uint8ClampedArray, template: Uint8Array, side: Side) {
  const avg = [0, 0, 0];
  for (let i = 0; i < pixels; i++) avg[i % 3] += template[i] / samples;
  const centered = Float32Array.from(template, (v, i) => v - avg[i % 3]);
  const energy = centered.reduce((n, x) => n + x * x, 0);
  for (let y = 128; y <= 138; y++)
    for (let x = 4; x <= 14; x++) {
      let r = 0,
        g = 0,
        b = 0,
        square = 0,
        dot = 0,
        i = 0;
      for (let j = 0; j < size; j++) {
        let p = pixel(side * corner + x, y + j);
        for (let k = 0; k < size; k++, p += 4) {
          const u = data[p],
            v = data[p + 1],
            w = data[p + 2];
          r += u;
          g += v;
          b += w;
          square += u * u + v * v + w * w;
          dot += u * centered[i++] + v * centered[i++] + w * centered[i++];
        }
      }
      const variance = square - (r * r + g * g + b * b) / samples;
      if (variance > 0 && dot >= 0.5 * Math.sqrt(energy * variance)) return true;
    }
  return false;
}

function medianIcon(opening: Pair<Uint8Array>[], side: Side) {
  const result = new Uint8Array(pixels);
  const sum = [0, 0, 0],
    squared = [0, 0, 0];
  const mid = opening.length / 2;
  for (let i = 0; i < pixels; i++) {
    const values = opening.map((frame) => frame[side][i]).sort((a, b) => a - b);
    const n = (result[i] = Math.floor((values[mid - 1] + values[mid]) / 2));
    sum[i % 3] += n;
    squared[i % 3] += n * n;
  }
  // A cropped or blank source can produce three identical empty regions.
  const deviation = sum.map((n, c) => Math.sqrt(squared[c] / samples - (n / samples) ** 2));
  return deviation[0] + deviation[1] + deviation[2] >= 24 ? result : null;
}

export class StockTracker {
  private readonly opening: Pair<Uint8Array>[] = [];
  private readonly pending: Pair<number> = [0, 0];
  private readonly left: Pair<number> = [3, 3];
  private icons?: Pair<Uint8Array>;

  interrupted() {
    this.pending.fill(0);
    this.opening.length = 0;
  }
  private calibrate(data: Uint8ClampedArray) {
    const frame: Pair<Uint8Array> = [icon(data, 0), icon(data, 1)];
    if (
      !sides.every(
        (side) => visible(data, frame[side], side, 1) && visible(data, frame[side], side, 2),
      )
    ) {
      this.opening.length = 0;
      return;
    }
    this.opening.push(frame);
    if (this.opening.length === 10) {
      const left = medianIcon(this.opening, 0),
        right = medianIcon(this.opening, 1);
      this.opening.length = 0;
      if (left && right) this.icons = [left, right];
    }
  }
  read(data: Uint8ClampedArray): Pair<number> | undefined {
    if (!this.icons) {
      this.calibrate(data);
      return this.icons ? [...this.left] : undefined;
    }
    const icons = this.icons;
    if (this.left.includes(0)) return [...this.left];
    for (const side of sides) {
      const other = side === 0 ? 1 : 0;
      const slot = this.left[side] - 1;
      const missing =
        !visible(data, icons[side], side, slot, 48) &&
        (slot > 0 || !stillShaped(data, icons[side], side));
      let corroborated = false;
      if (missing) {
        // Another icon on the same player must remain legible, or for
        // the last stock, at least one of the opponent's icons.
        if (slot > 0) corroborated = visible(data, icons[side], side, slot - 1);
        else
          for (let k = 0; k < this.left[other]; k++) {
            if (visible(data, icons[other], other, k)) corroborated = true;
          }
      }
      this.pending[side] = corroborated ? this.pending[side] + 1 : 0;
    }
    if (this.pending.every((n) => n >= 3) && this.left.includes(1)) this.pending.fill(0);
    for (const side of sides)
      if (this.pending[side] >= 3) {
        this.pending[side] = 0;
        this.left[side]--;
      }
    return [...this.left];
  }
}
