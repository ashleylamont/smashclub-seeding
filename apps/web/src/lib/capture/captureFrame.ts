// Pack just the two HUD corners and a thumbnail for a single canvas readback.
// Geometry is in pixels of a clean 1920 × 1080 three-stock singles feed.
export const corner = 248;
export const height = 166;
export const thumbnail = 128;
export const width = corner * 2 + thumbnail;
export type Side = 0 | 1;
export const sides = [0, 1] as const;
export function pixel(x: number, y: number) {
  return (x + y * width) * 4;
}

export function sourceSize(source: CanvasImageSource): [number, number] {
  if ('videoWidth' in source) return [source.videoWidth, source.videoHeight];
  if ('naturalWidth' in source) return [source.naturalWidth, source.naturalHeight];
  if ('displayWidth' in source) return [source.displayWidth, source.displayHeight];
  return [Number(source.width), Number(source.height)];
}

export function captureFrame(ctx: CanvasRenderingContext2D, source: CanvasImageSource) {
  const [w, h] = sourceSize(source);
  if (!w || !h || Math.abs(w / h - 16 / 9) > 0.02) return;
  ctx.drawImage(source, corner * 2, 0, thumbnail, 72);
  for (const i of sides) {
    ctx.drawImage(
      source,
      ((472 + i * 740) * w) / 1920,
      (910 * h) / 1080,
      (corner * w) / 1920,
      (height * h) / 1080,
      i * corner,
      0,
      corner,
      height,
    );
  }
  return ctx.getImageData(0, 0, width, height).data;
}

// Controller ports determine ribbon colours independently of the player tags.
// Keep the original red/blue test and accept distinct saturated port colours.
// A shared vertical offset accommodates slight cropping or capture scaling.
function ribbon(data: Uint8ClampedArray, side: Side, top: number) {
  let red = 0,
    green = 0,
    blue = 0;
  for (let y = top; y < top + 4; y++)
    for (let x = 83; x < 228; x++) {
      const p = pixel(side * corner + x, y);
      red += data[p];
      green += data[p + 1];
      blue += data[p + 2];
    }
  const min = 40 * 145 * 4;
  if (green - Math.max(red, blue) > min) return 'green';
  if (Math.min(red, green) - blue > min) return 'yellow';
  if (red - blue > min) return 'red';
  if (blue - red > min) return 'blue';
}
export function activeHud(data: Uint8ClampedArray) {
  for (const y of [91, 89, 93, 87, 95]) {
    const left = ribbon(data, 0, y);
    const right = ribbon(data, 1, y);
    if (left && right && left !== right) return true;
  }
  return false;
}

// Look for the paired red / blue name ribbons below bright character titles.
export function versusScreen(data: Uint8ClampedArray) {
  return sides.every((side) => {
    const offset = corner * 2 + side * 64;
    let margin = 0;
    for (let x = 7; x < 19; x++)
      for (let y = 10; y < 13; y++) {
        const p = pixel(offset + x, y);
        margin += data[p] - data[p + 2];
      }
    if ((side ? -margin : margin) < 72 * 36) return false;
    let bright = 0;
    for (let x = 9; x < 59; x++)
      for (let y = 1; y < 9; y++) {
        const p = pixel(offset + x, y);
        if (Math.min(data[p], data[p + 1], data[p + 2]) > 200) bright++;
      }
    return bright >= 12;
  });
}

// Port of the finishing-zoom detector in tools/capture-rehearsal/zooms.py.
// A red scene must also have bright streaks that radiate from the centre.
// The response is visual only. Never infer a stock loss from a zoom.
export function rayScore(data: Uint8ClampedArray) {
  let red = 0,
    light = 0;
  for (let y = 0; y < 72; y++)
    for (let x = 0; x < thumbnail; x++) {
      const p = pixel(corner * 2 + x, y);
      if (data[p] >= 120 && data[p + 1] <= 95 && data[p + 2] <= 90) red++;
      if (data[p] >= 205 && data[p + 1] >= 156 && data[p + 2] >= 90) light++;
    }
  if (red < 0.05 * thumbnail * 72 || light < 0.07 * thumbnail * 72) return 0;
  const gray = new Uint8Array(thumbnail * 72);
  for (let y = 0; y < 72; y++)
    for (let x = 0; x < thumbnail; x++) {
      const p = pixel(corner * 2 + x, y);
      gray[y * thumbnail + x] = Math.round(
        0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2],
      );
    }
  let score = 0;
  for (let y = 1; y < 71; y++)
    for (let x = 1; x < thumbnail - 1; x++) {
      const p = y * thumbnail + x;
      const t = p - thumbnail,
        b = p + thumbnail;
      // Sobel edges across and along each potential ray.
      const dx =
        gray[t + 1] + 2 * gray[p + 1] + gray[b + 1] - gray[t - 1] - 2 * gray[p - 1] - gray[b - 1];
      const dy = gray[b - 1] + 2 * gray[b] + gray[b + 1] - gray[t - 1] - 2 * gray[t] - gray[t + 1];
      const a = x - 63.5,
        v = y - 35.5;
      score += (Math.abs(dx * v - dy * a) - Math.abs(dx * a + dy * v)) / Math.hypot(a, v);
    }
  return score / (thumbnail * 72);
}
