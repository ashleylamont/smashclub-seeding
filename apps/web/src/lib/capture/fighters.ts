import { CHARACTERS } from '@smashclub/shared';
import { corner, pixel, sides, type Side } from './captureFrame';

// Stock icons are ~24px in a clean 1080p singles feed. Compare the three
// repetitions together, so the stage behind their transparent edges averages out.
const size = 24;
const area = size * size;
type Reference = { slug: string; templates: Float32Array[] };
let prepared: Promise<Reference[]> | undefined;

function normalize(v: Float32Array) {
  let sum = 0,
    energy = 0;
  for (const n of v) sum += n;
  for (let i = 0; i < area; i++) {
    v[i] -= sum / area;
    energy += v[i] * v[i];
  }
  const scale = Math.sqrt(energy) || 1;
  for (let i = 0; i < area; i++) v[i] /= scale;
  return v;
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
    return normalize(plane);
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
      windows.push(normalize(plane));
    }
  let first = 0,
    runner = 0,
    winner: string | null = null;
  for (const { slug, templates } of refs) {
    let best = 0;
    for (const ref of templates)
      for (const slice of windows) {
        let similarity = 0;
        for (let i = 0; i < area; i++) similarity += ref[i] * slice[i];
        best = Math.max(similarity, best);
      }
    if (best > first) {
      runner = first;
      first = best;
      winner = slug;
    } else runner = Math.max(runner, best);
  }
  return first >= 0.77 && first - runner >= 0.08 ? winner : null;
}

function accumulate(frame: Uint8ClampedArray, side: Side, buffer: Float32Array) {
  for (let y = 0; y < 26; y++)
    for (let x = 0; x < 26; x++)
      for (let slot = 0; slot < 3; slot++) {
        const p = pixel(corner * side + 3 + x + 26 * slot, 127 + y);
        buffer[y * 26 + x] += frame[p] + frame[p + 1] + frame[p + 2];
      }
}

export class FighterReader {
  private samples = sides.map(() => new Float32Array(26 * 26));
  private count = 0;
  private votes: [string | null, string | null] = [null, null];
  private result: [string | null, string | null] = [null, null];
  read(pixels: Uint8ClampedArray, refs: Reference[]) {
    if (this.count >= 12 || !refs.length) return this.result;
    for (const side of sides) accumulate(pixels, side, this.samples[side]);
    if (++this.count % 4 === 0) {
      for (const side of sides) {
        const candidate = recognize(this.samples[side], refs);
        this.result[side] = candidate === this.votes[side] ? candidate : null;
        this.votes[side] = candidate;
        this.samples[side].fill(0);
      }
    }
    return this.result;
  }
}
