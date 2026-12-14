import type { CaptureFrame } from '@smashclub/shared';
import {
  activeHud,
  captureFrame,
  height,
  rayScore,
  sides,
  versusScreen,
  width,
} from './captureFrame';
import { StockTracker } from './stocks';
import { DamageReader } from './damage';

/** Screen order only. The desk owns game numbering and entrant identity. */
export type CaptureReading = Omit<CaptureFrame, 'game'>;

class Meter {
  private readonly history: { at: number; damage: number }[] = [];
  private count = 3;

  read(now: number, count: number, damage: number | null) {
    if (count !== this.count) {
      this.history.length = 0;
      this.count = count;
    }
    const last = this.history.at(-1);
    if (!count) return { value: null, gain: 0 };
    // Keep the last clean number through a hit flash. Break the four-second
    // burst history across respawns, substantial healing and stale readings.
    if (damage != null) {
      if (last && (last.damage - damage > 15 || now - last.at > 1250)) this.history.length = 0;
      this.history.push({ at: now, damage });
    }
    while (this.history.length > 1 && now - this.history[0].at > 4000) this.history.shift();
    const value = damage ?? last?.damage ?? null;
    return { value, gain: value == null ? 0 : Math.max(0, value - this.history[0].damage) };
  }
}

/** Single causal pass over packed HUD samples. Aim for five new frames/s. */
export class HudReader {
  private tracker = new StockTracker();
  private pause?: { tracker: StockTracker; matches: number };
  resumed = false;
  get paused() {
    return Boolean(this.pause);
  }
  get suggested() {
    return this.tracker.suggested;
  }
  private meters = [new Meter(), new Meter()];
  private readonly damage = new DamageReader();
  private last: CaptureReading = { phase: 'waiting' };
  signal: 'ribbons' | 'icons' | 'missing' = 'missing';
  private sampled = -Infinity;
  private seen = -Infinity;
  private introAt = -Infinity;
  private introUntil = -Infinity;
  private rayAt = -Infinity;
  private rayPeak = 0;
  private zoomUntil = -Infinity;

  reset() {
    this.pause = undefined;
    this.resumed = false;
    this.signal = 'missing';
    this.tracker = new StockTracker();
    this.meters = [new Meter(), new Meter()];
    this.last = { phase: 'waiting' };
    this.sampled = this.seen = this.rayAt = this.zoomUntil = -Infinity;
    this.introAt = this.introUntil = -Infinity;
    this.rayPeak = 0;
  }

  correct(stocks: [number, number], now: number) {
    if (
      this.last.phase !== 'playing' ||
      this.signal === 'missing' ||
      now - this.sampled > 600 ||
      !this.tracker.start(stocks)
    )
      return false;
    this.meters = [new Meter(), new Meter()];
    this.last = { phase: 'playing', stocks: [...stocks] };
    return true;
  }

  start(stocks: [number, number], now: number) {
    if (this.last.phase !== 'waiting' || now - this.sampled > 600 || !this.tracker.start(stocks))
      return false;
    this.pause = undefined;
    this.last = { phase: 'playing', stocks: [...stocks] };
    this.seen = now;
    return true;
  }

  private checkPause(data: Uint8ClampedArray, ribbons: boolean, now: number) {
    this.resumed = false;
    if (!this.pause) return;
    const { tracker } = this.pause;
    if (now - this.sampled > 600) this.pause.matches = 0;
    if (!(ribbons || tracker.holdsManual(data)) || !tracker.matchesPause(data)) {
      this.pause.matches = 0;
      return;
    }
    if (++this.pause.matches < 3) return;
    this.tracker = tracker;
    this.pause = undefined;
    this.resumed = true;
  }

  read(data: Uint8ClampedArray, now: number): CaptureReading {
    if (now < this.sampled || now - this.sampled > 3000) this.reset();
    if (now - this.sampled < 140) return this.last;
    if (now - this.sampled > 600) this.tracker.interrupted();
    this.tracker.sample(data);
    const ribbons = activeHud(data);
    this.checkPause(data, ribbons, now);
    // Manual tracking can still read the digits and intermediate stocks
    // when the colour strips are obscured. Both leading icons must match,
    // so this fallback can never claim somebody lost their last stock.
    const present = ribbons || this.tracker.holdsManual(data);
    this.signal = ribbons ? 'ribbons' : present ? 'icons' : 'missing';
    if (!present && now - this.seen >= 3000 && this.last.stocks) {
      // Fresh video without a HUD is different from a disconnected input.
      // Clear stale stats while retaining a possible paused game locally.
      const paused = this.last.phase === 'playing' ? this.tracker : undefined;
      this.reset();
      if (paused) {
        paused.interrupted();
        this.pause = { tracker: paused, matches: 0 };
      }
    }
    this.sampled = now;
    if (!present) {
      this.tracker.interrupted();
      if (!this.last.stocks && versusScreen(data)) {
        if (now - this.introAt <= 350) {
          this.introUntil = now + 800;
          this.pause = undefined;
        }
        this.introAt = now;
      }
    } else {
      this.seen = now;
    }
    if (this.last.phase === 'finished') return this.last;
    const stocks = present ? this.tracker.read(data) : this.last.stocks;
    if (!stocks && ribbons) this.tracker.suggest(data);
    if (!stocks) return (this.last = { phase: now < this.introUntil ? 'intro' : 'waiting' });
    this.pause = undefined;
    const winner = stocks[0] === 0 ? 1 : stocks[1] === 0 ? 0 : undefined;
    const damage: [number | null, number | null] = [null, null];
    const burst: [number, number] = [0, 0];
    for (const side of sides) {
      const result = this.meters[side].read(
        now,
        stocks[side],
        present ? this.damage.read(data, side) : null,
      );
      damage[side] = result.value;
      burst[side] = result.gain;
    }
    if (stocks.includes(1)) {
      const rays = rayScore(data);
      // The first strong flash can hide most rays on the next sample.
      if (rays > (this.rayPeak > 40 ? 12 : 20)) {
        if (now - this.rayAt <= 450 && Math.max(this.rayPeak, rays) > 40)
          this.zoomUntil = now + 800;
        this.rayAt = now;
        this.rayPeak = rays;
      }
    }
    return (this.last = {
      phase: winner == null ? 'playing' : 'finished',
      stocks,
      damage,
      burst,
      winner,
      finishZoom: winner == null && this.zoomUntil > now,
    });
  }
}

export class CaptureReader {
  private ctx?: CanvasRenderingContext2D;
  private readonly hud = new HudReader();
  private packed?: Uint8ClampedArray;

  get suggested() {
    return this.hud.suggested;
  }
  correct(stocks: [number, number]) {
    return this.hud.correct(stocks, performance.now());
  }
  start(stocks: [number, number]) {
    return this.hud.start(stocks, performance.now());
  }

  get paused() {
    return this.hud.paused;
  }
  get resumed() {
    return this.hud.resumed;
  }

  get signal() {
    return this.hud.signal;
  }

  /** Current frame for local name matching. Never send pixels to the overlay. */
  get pixels() {
    return this.packed;
  }

  reset() {
    this.ctx = undefined;
    this.packed = undefined;
    this.hud.reset();
  }

  read(source: CanvasImageSource, nowMs: number): CaptureReading {
    if (!this.ctx) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
      if (!ctx) throw new Error('Frame capture unavailable');
      this.ctx = ctx;
    }
    const data = captureFrame(this.ctx, source);
    this.packed = data;
    if (!data) {
      this.hud.reset();
      return { phase: 'waiting' };
    }
    return this.hud.read(data, nowMs);
  }
}
