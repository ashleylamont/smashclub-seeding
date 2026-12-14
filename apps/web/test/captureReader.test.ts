import { describe, expect, it } from 'vitest';
import { captureFrameSchema } from '@smashclub/shared';
import { HudReader } from '../src/lib/capture/reader';
import { captureFrame, corner, height, pixel, sides, width } from '../src/lib/capture/captureFrame';

const blank = () => new Uint8ClampedArray(width * height * 4);

function hud(left = 3, right = 3) {
  const frame = blank();
  for (const side of sides) {
    const x = side * corner;
    for (let j = 91; j < 95; j++)
      for (let i = 83; i < 228; i++) frame[pixel(x + i, j) + 2 * side] = 200;
    for (let stock = 0; stock < (side ? right : left); stock++) {
      for (let j = 0; j < 14; j++)
        for (let i = 0; i < 14; i++) {
          const dot = pixel(x + 9 + stock * 26 + i, 133 + j);
          frame.set(i > 5 && i < 11 && j > 1 && j < 10 ? [255, 50, 225] : [40, 180, 45], dot);
        }
    }
  }
  return frame;
}

// Draw a slanted hollow digit with a rounded rim, optionally filling the
// middle to make an eight. This is synthetic geometry, no video needed.
function digit(frame: Uint8ClampedArray, place: number, eight: boolean, rgb: number[]) {
  const x0 = 134 - place * 50;
  const [slant, cut, stroke, cap] = eight ? [5, 9, 13, 8] : [3, 6, 11, 12];
  for (let y = 0; y < 63; y++)
    for (let x = 0; x < 40; x++) {
      const edge = 16 - Math.abs(x - 19.5 + (slant * (y - 31)) / 31),
        end = Math.min(y, 62 - y);
      if (edge < 0 || edge + end < cut) continue;
      if (edge < stroke || end < cap || (eight && Math.abs(y - 31) < 6))
        frame.set(rgb, pixel(x0 + x, 14 + y));
    }
}

function run() {
  const reader = new HudReader();
  let now = 0;
  return (data: Uint8ClampedArray, count = 1) => {
    for (let i = 1; i < count; i++) reader.read(data, (now += 200));
    return reader.read(data, (now += 200));
  };
}

describe('capture reader', () => {
  it('declines a non-16:9 source before drawing any frame', () => {
    const ctx = {} as CanvasRenderingContext2D;
    expect(
      captureFrame(ctx, { videoWidth: 1024, videoHeight: 768 } as HTMLVideoElement),
    ).toBeUndefined();
  });
  it('requires both bright nameplates over multiple frames to announce the intro', () => {
    const tick = run();
    const frame = blank();
    for (const side of sides) {
      const x = corner * 2 + side * 64;
      for (let i = 7; i < 19; i++)
        for (let y = 10; y <= 12; y++) frame[pixel(x + i, y) + side * 2] = 220;
      for (let i = 10; i < 42; i++) frame.set([235, 250, 255], pixel(x + i, 5));
    }
    expect(tick(frame).phase).toBe('waiting');
    expect(tick(frame).phase).toBe('intro');
    expect(tick(blank()).phase).toBe('intro');
    expect(tick(blank(), 5).phase).toBe('waiting');
  });
  it('never calibrates on empty, mid-game or interrupted HUDs', () => {
    const tick = run();
    expect(tick(hud(0, 0), 12).phase).toBe('waiting');
    expect(tick(hud(3, 2), 12).phase).toBe('waiting');
    tick(hud(), 8);
    tick(blank());
    expect(tick(hud(), 8).phase).toBe('waiting');
    expect(tick(hud(), 2).stocks).toEqual([3, 3]);
    expect(tick(blank(), 15)).toEqual({ phase: 'waiting' });
  });
  it('resumes the same mid-game stocks after a long pause without counting covered icons', () => {
    const reader = new HudReader();
    let now = 0;
    function tick(data: Uint8ClampedArray, n = 1) {
      for (let i = 1; i < n; i++) reader.read(data, (now += 200));
      return reader.read(data, (now += 200));
    }
    tick(hud(), 10);
    tick(hud(2, 3), 3);
    tick(hud(1, 3), 2);
    expect(tick(blank(), 300)).toEqual({ phase: 'waiting' });
    expect(reader.paused).toBe(true);
    expect(tick(hud(1, 3), 4).stocks).toBeUndefined();
    expect(tick(hud(2, 3), 2).stocks).toBeUndefined();
    expect(tick(hud(2, 3)).stocks).toEqual([2, 3]);
    expect(reader.resumed).toBe(true);
    expect(tick(hud(1, 3), 2).stocks).toEqual([2, 3]);
    expect(tick(hud(1, 3)).stocks).toEqual([1, 3]);
    tick(blank(), 25);
    expect(tick(hud(), 10).stocks).toEqual([3, 3]);
    expect(reader.resumed).toBe(false);
    expect(reader.paused).toBe(false);
  });
  it('never carries a paused game through a new intro or a source reset', () => {
    const tick = run();
    tick(hud(), 10);
    tick(hud(2, 3), 3);
    tick(blank(), 20);
    const intro = blank();
    for (const side of sides) {
      const x = corner * 2 + side * 64;
      for (let i = 7; i < 19; i++)
        for (let y = 10; y <= 12; y++) intro[pixel(x + i, y) + side * 2] = 220;
      for (let i = 10; i < 42; i++) intro.set([235, 250, 255], pixel(x + i, 5));
    }
    expect(tick(intro, 2).phase).toBe('intro');
    expect(tick(hud(2, 3), 15).stocks).toBeUndefined();
  });
  it('suggests one against three and can recalibrate a wrong manual start without a phantom loss', () => {
    const reader = new HudReader();
    for (let i = 0; i < 6; i++) reader.read(hud(1, 3), i * 200);
    expect(reader.suggested).toEqual([1, 3]);
    expect(reader.start([3, 3], 1020)).toBe(true);
    for (let i = 6; i < 12; i++) reader.read(hud(1, 3), i * 200);
    expect(reader.correct([0, 3], 2220)).toBe(false);
    expect(reader.correct([1, 3], 2220)).toBe(true);
    expect(reader.read(hud(1, 3), 2400).stocks).toEqual([1, 3]);
    for (let i = 13; i < 16; i++) reader.read(hud(1, 2), i * 200);
    expect(reader.read(hud(1, 2), 3200).stocks).toEqual([1, 2]);
    for (let i = 17; i < 20; i++) reader.read(hud(0, 2), i * 200);
    expect(reader.read(hud(0, 2), 4000).winner).toBe(1);
    expect(reader.correct([1, 1], 4010)).toBe(false);
  });
  it('tolerates two transient icon misses but still needs a clean last frame', () => {
    const tick = run();
    tick(hud(), 5);
    tick(hud(3, 2), 2);
    expect(tick(hud(), 5).stocks).toEqual([3, 3]);
  });
  it('can start manually without matching names or six identical icons and resets after signal loss', () => {
    const reader = new HudReader();
    for (let i = 0; i < 5; i++) reader.read(blank(), i * 200);
    expect(reader.start([3, 3], 820)).toBe(false);
    for (let i = 5; i < 11; i++) reader.read(hud(2, 1), i * 200);
    expect(reader.start([0, 3], 2020)).toBe(false);
    expect(reader.start([2, 1], 2020)).toBe(true);
    expect(reader.read(hud(2, 1), 2200).stocks).toEqual([2, 1]);
    expect(reader.start([3, 3], 2220)).toBe(false);
    for (let i = 0; i < 3; i++) reader.read(hud(1, 1), 2400 + i * 200);
    expect(reader.read(hud(1, 1), 3000).stocks).toEqual([1, 1]);
    expect(reader.read(blank(), 6100).phase).toBe('waiting');
  });
  it('never invents losses for stock icons missing throughout manual calibration', () => {
    const reader = new HudReader();
    for (let i = 0; i < 5; i++) reader.read(hud(3, 1), i * 200);
    expect(reader.start([3, 3], 810)).toBe(true);
    for (let i = 5; i < 20; i++) expect(reader.read(hud(3, 1), i * 200).stocks).toEqual([3, 3]);
  });
  it('tracks two humans on blue and yellow controller ports, with a slight vertical offset', () => {
    const tick = run();
    function ports(left: number) {
      const frame = hud(left, 3);
      for (const side of sides)
        for (let y = 87; y < 95; y++)
          for (let x = 83; x < 228; x++)
            frame.set(
              y >= 91 ? [0, 0, 0] : side ? [220, 175, 10] : [15, 20, 240],
              pixel(side * corner + x, y),
            );
      return frame;
    }
    expect(tick(ports(3), 10).stocks).toEqual([3, 3]);
    expect(tick(ports(2), 3).stocks).toEqual([2, 3]);
    tick(ports(1), 3);
    expect(tick(ports(0), 3).winner).toBe(1);
  });
  it('reads damage and losses after a manual start without colour ribbons but cannot award a win on icons alone', () => {
    const reader = new HudReader();
    function noBars(n: number) {
      const frame = hud(n, 3);
      frame.fill(0, pixel(0, 91), pixel(0, 95));
      digit(frame, 0, false, [245, 245, 245]);
      return frame;
    }
    for (let i = 0; i < 6; i++) reader.read(noBars(3), i * 200);
    expect(reader.start([3, 3], 1010)).toBe(true);
    expect(reader.read(noBars(3), 1200).damage).toEqual([0, null]);
    expect(reader.signal).toBe('icons');
    for (let i = 7; i < 10; i++) reader.read(noBars(2), i * 200);
    expect(reader.read(noBars(2), 2000).stocks).toEqual([2, 3]);
    for (let i = 11; i < 14; i++) reader.read(noBars(1), i * 200);
    for (let i = 14; i < 20; i++) expect(reader.read(noBars(0), i * 200).winner).toBeUndefined();
    expect(reader.signal).toBe('missing');
  });
  it('holds through obscured digits, registers a burst and resets damage on loss', () => {
    const tick = run();
    const frame = hud();
    digit(frame, 0, false, [245, 245, 245]);
    expect(tick(frame, 10).damage).toEqual([0, null]);
    digit(frame, 1, true, [227, 53, 10]);
    digit(frame, 0, false, [227, 53, 10]);
    expect(tick(frame).burst).toEqual([80, 0]);
    expect(tick(hud()).damage).toEqual([80, null]);
    expect(tick(hud(2, 3), 3).damage).toEqual([null, null]);
  });
  it('rejects a missing leading digit when the colour rules out a low reading', () => {
    const frame = hud();
    digit(frame, 0, true, [230, 25, 10]);
    expect(run()(frame, 10).damage).toEqual([null, null]);
  });
  it('protects a darkened final icon until its shape disappears', () => {
    const tick = run();
    tick(hud(), 10);
    tick(hud(2, 3), 3);
    tick(hud(1, 3), 3);
    const dimmed = hud(1, 3);
    for (let y = 133; y < 147; y++)
      for (let x = 9; x < 23; x++) for (let c = 0; c < 3; c++) dimmed[pixel(x, y) + c] *= 0.2;
    expect(tick(dimmed, 5).stocks).toEqual([1, 3]);
    expect(tick(hud(0, 3), 3).winner).toBe(1);
  });
  it('requires fresh consecutive samples and visible corroboration for every loss', () => {
    const tick = run();
    tick(hud(), 10);
    expect(tick(hud(3, 2), 2).stocks).toEqual([3, 3]);
    tick(blank());
    expect(tick(hud(3, 2), 2).stocks).toEqual([3, 3]);
    tick(hud());
    expect(tick(hud(2, 2), 3).stocks).toEqual([2, 2]);
    expect(tick(hud(1, 1), 3).stocks).toEqual([1, 1]);
    expect(tick(hud(0, 0), 5).winner).toBeUndefined();
    const result = tick(hud(0, 1), 3);
    expect(result).toMatchObject({ phase: 'finished', stocks: [0, 1], winner: 1 });
    expect(captureFrameSchema.safeParse({ ...result, game: 1 }).success).toBe(true);
    expect(tick(hud(0, 1), 5)).toEqual(result);
    expect(tick(blank(), 15)).toEqual({ phase: 'waiting' });
  });
  it('does not treat a dramatic zoom as an outcome and ignores repeated timestamps', () => {
    const reader = new HudReader();
    for (let i = 0; i < 10; i++) reader.read(hud(), i * 200);
    for (let i = 0; i < 6; i++) reader.read(hud(3, 2), 2000);
    expect(reader.read(hud(3, 2), 2000).stocks).toEqual([3, 3]);
    for (let i = 1; i <= 6; i++) reader.read(hud(3, i <= 3 ? 2 : 1), 2000 + i * 200);
    const frame = hud(3, 1);
    for (let y = 0; y < 72; y++)
      for (let x = 0; x < 128; x++) {
        const stripe = Math.sin(40 * Math.atan2(y - 35.5, x - 63.5)) > 0;
        frame.set(stripe ? [255, 255, 255] : [255, 0, 0], pixel(2 * corner + x, y));
      }
    reader.read(frame, 3400);
    expect(reader.read(frame, 3600)).toMatchObject({
      phase: 'playing',
      finishZoom: true,
      stocks: [3, 1],
    });
    expect(reader.read(hud(3, 1), 7500)).toEqual({ phase: 'waiting' });
  });
});
