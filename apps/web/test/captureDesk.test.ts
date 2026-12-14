import { describe, expect, it } from 'vitest';
import type { CaptureFrame } from '@smashclub/shared';
import { Moments } from '../src/lib/capture/analysis';
import { gamePoint } from '../src/lib/capture/gamePoint';

describe('capture desk', () => {
  const match = {
    id: 'pair',
    stationId: 'stage',
    score1: 0,
    score2: 1,
    revision: 42,
    progressRevision: 3,
  };
  it.each([
    [false, 0, 1, 1],
    [false, 1, 0, 2],
    [true, 0, 0, 2],
    [true, 1, 1, 1],
  ] as const)(
    'maps swapped=%s, side=%s to the canonical score',
    (swapped, winner, score1, score2) => {
      expect(gamePoint(match, { swapped, revision: 7 }, winner)).toEqual({
        kind: 'progress',
        matchId: 'pair',
        expectedRevision: 42,
        expectedProgressRevision: 3,
        capture: { stationId: 'stage', sideRevision: 7 },
        score1,
        score2,
      });
    },
  );
  it('never finishes a match or increments beyond supported scores', () => {
    expect(gamePoint({ ...match, score1: 5 }, { swapped: false, revision: 2 }, 0)).toBeUndefined();
    expect(
      gamePoint({ ...match, stationId: null }, { swapped: false, revision: 2 }, 0),
    ).toBeUndefined();
  });
  it('marks one win per game and retains its id through the post-game shot', () => {
    const moments = new Moments();
    const sample = (phase: CaptureFrame['phase'], game: number, now: number) =>
      moments.read(
        {
          game,
          phase,
          ...(phase === 'playing'
            ? { stocks: [2, 1] as [number, number] }
            : phase === 'finished'
              ? { stocks: [2, 0] as [number, number], winner: 0 }
              : {}),
        },
        now,
        ['A', 'B'],
      );
    expect(sample('playing', 1, 0).winId).toBeUndefined();
    const first = sample('finished', 1, 200);
    expect(first.highlight?.text).toBe('A wins game 1');
    expect(sample('finished', 1, 400).winId).toBe(first.winId);
    expect(sample('waiting', 2, 2200).winId).toBe(first.winId);
    sample('playing', 2, 5000);
    expect(sample('finished', 2, 5300).winId).not.toBe(first.winId);
  });
  it('marks a stock trade and clears old deficit and burst context between games', () => {
    const moments = new Moments();
    const read = (stocks: [number, number], at: number) =>
      moments.read({ game: 1, phase: 'playing', stocks }, at, ['A', 'B']).highlight;
    read([3, 3], 100);
    expect(read([2, 3], 1000)?.kind).toBe('stock');
    expect(read([2, 2], 2500)?.kind).toBe('trade');
    moments.read({ game: 2, phase: 'waiting' }, 4000, ['A', 'B']);
    read([1, 3], 6000);
    read([1, 2], 6500);
    expect(read([1, 1], 8000)?.kind).toBe('rally');
  });
});

it('requires repeatable distinct stock patterns and rejects a lookalike', async () => {
  const { FighterReader, templates } = await import('../src/lib/capture/fighters');
  const { width, height, pixel } = await import('../src/lib/capture/captureFrame');
  const rgba = new Uint8ClampedArray(24 * 24 * 4);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < 24; y++)
    for (let x = 0; x < 24; x++) {
      const v = x > 6 && x + y < 27 ? 230 : 12;
      const shade = [v, v, v, 255];
      rgba.set(shade, (y * 24 + x) * 4);
      for (let i = 0; i < 3; i++) data.set(shade, pixel(x + 4 + 26 * i, y + 128));
    }
  const reader = new FighterReader();
  const refs = [{ slug: 'fox', templates: templates(rgba) }];
  for (let i = 0; i < 7; i++) expect(reader.read(data, refs)).toEqual([null, null]);
  expect(reader.read(data, refs)).toEqual(['fox', null]);
  const late = new FighterReader();
  const blank = new Uint8ClampedArray(data.length);
  for (let i = 0; i < 12; i++) late.read(blank, refs, [1, 2]);
  for (let i = 0; i < 31; i++) late.read(data, refs, [1, 2]);
  expect(late.read(data, refs, [1, 2])).toEqual(['fox', null]);
  for (let i = 0; i < 31; i++) late.read(blank, refs, [1, 1]);
  expect(late.read(blank, refs, [1, 1])).toEqual(['fox', null]);
  const uncertain = new FighterReader();
  const ambiguous = [...refs, { ...refs[0], slug: 'falco' }];
  for (let i = 0; i < 12; i++) expect(uncertain.read(data, ambiguous)).toEqual([null, null]);
});
