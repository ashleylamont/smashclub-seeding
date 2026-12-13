import { describe, expect, it } from 'vitest';
import { corner, height, pixel, width } from '../src/lib/capture/captureFrame';
import { CaptureIdentity } from '../src/lib/capture/identity';

// Distinct centred patterns stand in for tags. No game or player imagery.
const a = [-20, 0, 20];
const b = [-45, -15, 15, 45];
const other = [-60, -30, 0, 30, 60];

function frame(left: number[], right: number[], white = 230) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (const [side, bars] of [left, right].entries()) {
    const offset = side * corner;
    for (let y = 91; y < 95; y++)
      for (let x = 83; x < 228; x++) data[pixel(offset + x, y) + side * 2] = 180;
    for (const bar of bars)
      for (let y = 99; y < 113; y++)
        for (let x = bar - 3; x < bar + 3; x++) {
          const p = pixel(offset + 144 + x, y);
          data.fill(white, p, p + 3);
        }
  }
  return data;
}

function calibrated() {
  const matcher = new CaptureIdentity();
  const pair = frame(a, b);
  for (let i = 0; i < 5; i++) expect(matcher.read(pair)).toBeUndefined();
  expect(matcher.ready).toBe(true);
  expect(matcher.calibrate()).toBe(true);
  return matcher;
}

describe('calibrated HUD tags', () => {
  it('tracks both directions against the original order, even after a swap', () => {
    const matcher = calibrated();
    for (const swap of [false, true, true, false]) {
      matcher.nextGame();
      expect(matcher.calibrated).toBe(true);
      expect(matcher.ready).toBe(false);
      const pair = swap ? frame(b, a, 190) : frame(a, b, 200);
      expect(matcher.read(pair)).toBeUndefined();
      expect(matcher.read(pair)).toBeUndefined();
      expect(matcher.read(pair)).toBeUndefined();
      expect(matcher.read(pair)).toBeUndefined();
      expect(matcher.read(pair)).toBe(swap ? 'swapped' : 'same');
    }
    matcher.reset();
    expect(matcher.calibrated).toBe(false);
    expect(matcher.calibrate()).toBe(false);
    for (let i = 0; i < 5; i++) expect(matcher.read(frame(b, a))).toBeUndefined();
  });

  it('cannot learn blank, cropped, duplicate or nearly identical tags', () => {
    for (const invalid of [
      frame([], b),
      frame([-15, 0, 45], b),
      frame(a, a),
      frame(a, [...a, 10]),
      new Uint8ClampedArray(width * height * 4).fill(255),
    ]) {
      const matcher = new CaptureIdentity();
      for (let i = 0; i < 6; i++) matcher.read(invalid);
      expect(matcher.calibrate()).toBe(false);
    }
  });

  it('abandons interrupted evidence and refuses to infer the other side from one match', () => {
    const matcher = calibrated();
    const swap = frame(b, a);
    matcher.read(swap);
    matcher.read(swap);
    expect(matcher.read(undefined)).toBeUndefined();
    expect(matcher.read(swap)).toBeUndefined();
    for (let i = 0; i < 6; i++) expect(matcher.read(frame(other, a))).toBeUndefined();
    expect(matcher.read(swap)).toBeUndefined();
    expect(matcher.read(swap)).toBeUndefined();
    expect(matcher.read(swap)).toBeUndefined();
    expect(matcher.read(swap)).toBeUndefined();
    expect(matcher.read(swap)).toBe('swapped');
  });

  it('relearns changed tags only when the operator confirms their new order', () => {
    const matcher = calibrated();
    const newTags = frame(other, b);
    matcher.nextGame();
    matcher.read(newTags);
    matcher.read(newTags);
    expect(matcher.calibrate()).toBe(false);
    for (let i = 0; i < 3; i++) expect(matcher.read(newTags)).toBeUndefined();
    expect(matcher.calibrate()).toBe(true);
    const swapped = frame(b, other);
    matcher.nextGame();
    matcher.read(swapped);
    matcher.read(swapped);
    expect(matcher.read(swapped)).toBeUndefined();
    expect(matcher.read(swapped)).toBeUndefined();
    expect(matcher.read(swapped)).toBe('swapped');
    for (let i = 0; i < 6; i++) expect(matcher.read(frame(a, b))).toBeUndefined();
  });
});

it('does not accept a tag with similar but different lettering even over many frames', () => {
  const matcher = calibrated();
  matcher.nextGame();
  const similar = frame(a, b);
  // Removing two columns in one of three bars gives a cosine similarity of ~0.943.
  for (let y = 99; y < 113; y++)
    for (let x = 141; x < 143; x++) {
      const pos = pixel(x, y);
      similar.fill(0, pos, pos + 3);
    }
  for (let i = 0; i < 12; i++) expect(matcher.read(similar)).toBeUndefined();
  expect(matcher.ready).toBe(true);
});
