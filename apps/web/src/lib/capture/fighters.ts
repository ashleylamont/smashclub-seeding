import { CHARACTERS } from '@smashclub/shared';
import { corner, pixel, sides, type Side } from './captureFrame';

// Stock icons are ~24px in a clean 1080p singles feed. Compare the remaining
// repetitions together, so the stage behind their transparent edges averages out.
const size = 24;
const area = size * size;
type Reference = { slug: string; templates: Float32Array[] };
let prepared: Promise<Reference[]> | undefined;

function normalize(v: Float32Array) {
  let sum = 0,
    energy = 0;
  for (const n of v) sum += n;
  for (let i = 0; i < v.length; i++) {
    v[i] -= sum / v.length;
    energy += v[i] * v[i];
  }
  const scale = Math.sqrt(energy) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= scale;
  return v;
}
// Costumes and stage colours can change the brightness of an entire icon.
// Compare the silhouette and internal edges as well as overall luminance.
function features(plane: Float32Array) {
  const inner = (size - 2) ** 2;
  const out = new Float32Array(area + 2 * inner);
  const dx = out.subarray(area, area + inner);
  const dy = out.subarray(area + inner);
  let j = 0;
  for (let y = 1; y < size - 1; y++)
    for (let x = 1; x < size - 1; x++) {
      const i = y * size + x;
      dx[j] = plane[i + 1] - plane[i - 1];
      dy[j++] = plane[i + size] - plane[i - size];
    }
  out.set(normalize(plane));
  normalize(dx);
  normalize(dy);
  // The dot product weights brightness twice as much as both gradients together.
  for (let i = area; i < out.length; i++) out[i] *= 0.5;
  return out;
}
export function templates(rgba: Uint8ClampedArray) {
  return [40, 120, 200].map((background) => {
    const plane = new Float32Array(area);
    for (let i = 0; i < area; i++) {
      const p = i * 4;
      const alpha = rgba[p + 3] / 255;
      plane[i] =
        (rgba[p] * 0.299 + rgba[p + 1] * 0.587 + rgba[p + 2] * 0.114) * alpha +
        background * (1 - alpha);
    }
    return features(plane);
  });
}

async function loadReferences() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];
  ctx.imageSmoothingQuality = 'high';
  const refs: Reference[] = [];
  await Promise.all(
    CHARACTERS.map(async ({ slug }) => {
      const image = new Image();
      image.src = `/characters/${slug}.png`;
      try {
        await image.decode();
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(image, 0, 0, size, size);
        refs.push({ slug, templates: templates(ctx.getImageData(0, 0, size, size).data) });
      } catch {
        /* Optional artwork may be missing in a deployment. */
      }
    }),
  );
  return refs;
}
export function fighterReferences() {
  return (prepared ??= loadReferences());
}

function recognize(sample: Float32Array, refs: Reference[]) {
  // Allow for one pixel of HUD shake in any direction.
  const windows: Float32Array[] = [];
  for (let dy = 0; dy < 3; dy++)
    for (let dx = 0; dx < 3; dx++) {
      const plane = new Float32Array(area);
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) plane[y * size + x] = sample[(y + dy) * 26 + x + dx];
      windows.push(features(plane));
    }
  let first = 0,
    runner = 0,
    winner: string | null = null;
  for (const { slug, templates } of refs) {
    let best = 0;
    for (const ref of templates)
      for (const slice of windows) {
        let similarity = 0;
        for (let i = 0; i < ref.length; i++) similarity += ref[i] * slice[i];
        best = Math.max(similarity / 1.5, best);
      }
    if (best > first) {
      runner = first;
      first = best;
      winner = slug;
    } else runner = Math.max(runner, best);
  }
  return first >= 0.77 && first - runner >= 0.08 ? winner : null;
}

function accumulate(frame: Uint8ClampedArray, side: Side, buffer: Float32Array, stocks: number) {
  for (let y = 0; y < 26; y++)
    for (let x = 0; x < 26; x++)
      for (let slot = 0; slot < stocks; slot++) {
        const p = pixel(corner * side + 3 + x + 26 * slot, 127 + y);
        buffer[y * 26 + x] +=
          (0.299 * frame[p] + 0.587 * frame[p + 1] + 0.114 * frame[p + 2]) / stocks;
      }
}

export class FighterReader {
  private samples = sides.map(() => new Float32Array(26 * 26));
  private count = 0;
  private votes: [string | null, string | null] = [null, null];
  private result: [string | null, string | null] = [null, null];
  read(pixels: Uint8ClampedArray, refs: Reference[], stocks: [number, number] = [3, 3]) {
    if (!refs.length || this.result.every(Boolean)) return this.result;
    // Retry unresolved sides in short bursts. A game may start mid-set,
    // or the stage behind one icon may obscure it for the first few seconds.
    const index = this.count++;
    if (index >= 12 && (index - 12) % 16 < 12) return this.result;
    for (const side of sides) {
      if (this.result[side] || !stocks[side]) continue;
      const sample = this.samples[side];
      accumulate(pixels, side, sample, stocks[side]);
      if (index % 4 !== 3) continue;
      const candidate = recognize(sample, refs);
      if (candidate && candidate === this.votes[side]) {
        this.result = [...this.result];
        this.result[side] = candidate;
      }
      this.votes[side] = candidate;
      sample.fill(0);
    }
    return this.result;
  }
}
