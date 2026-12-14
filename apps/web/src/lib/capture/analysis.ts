import { FighterReader, fighterReferences } from './fighters';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { CaptureReader } from './reader';
import { CaptureIdentity } from './identity';
import { sourceSize } from './captureFrame';
import type { CaptureFrame, Highlight } from './types';

export type Observation = {
  frame?: CaptureFrame;
  paused?: boolean;
  suggested?: [number, number];
  signal?: CaptureReader['signal'];
  roundId?: number;
  tagOrder?: 'same' | 'swapped';
  ready?: boolean;
  calibrated?: boolean;
  highlight?: Highlight;
  winId?: string;
  error?: string;
};

export class Moments {
  private last?: CaptureFrame;
  private lastHit = -Infinity;
  private drop?: { at: number; side: number };
  private trailing?: number;
  private latest?: Highlight;
  private winId?: string;
  read(frame: CaptureFrame, now: number, names: string[]) {
    const previous = this.last;
    this.last = frame;
    const mark = (kind: Highlight['kind'], text: string) => {
      const id = crypto.randomUUID();
      this.latest = { id, kind, text };
      if (kind === 'win') this.winId = id;
    };
    const { stocks, damage, burst, winner } = frame;
    if (!stocks) {
      this.trailing = this.drop = undefined;
      this.lastHit = -Infinity;
    } else if (previous?.phase === 'playing' && previous.stocks) {
      const lost = stocks.findIndex((n, i) => n < previous.stocks![i]);
      if (winner != null) {
        mark('win', `${names[winner]} wins game ${frame.game}`);
      } else if (lost >= 0) {
        if (this.drop && this.drop.side !== lost && now - this.drop.at <= 3000)
          mark('trade', `Stock trade · ${stocks.join('–')}`);
        else if (this.trailing != null && stocks.every((n) => n === 1))
          mark('rally', `${names[this.trailing]} draws level on last stock`);
        else mark('stock', `${names[1 - lost]} takes a stock · ${stocks.join('–')}`);
        this.drop = { at: now, side: lost };
      } else if (damage && previous.damage) {
        const high = damage.findIndex(
          (v, i) => v != null && v >= 200 && (previous.damage![i] ?? 0) < 200,
        );
        const big = burst?.findIndex((v, i) => v >= 40 && (previous.burst?.[i] ?? 0) < 40) ?? -1;
        if (high >= 0) mark('hold', `${names[high]} survives to 200%`);
        else if (big >= 0 && now - this.lastHit > 5000) {
          this.lastHit = now;
          mark('burst', `${names[1 - big]} lands ${Math.round(burst![big])}% in four seconds`);
        }
      }
    }
    if (stocks && Math.abs(stocks[0] - stocks[1]) === 2) this.trailing = stocks[0] === 1 ? 0 : 1;
    return { highlight: this.latest, winId: this.winId };
  }
}

// Chromium can continue delivering fresh frames even when the preview tab is
// behind the broadcast. Other browsers use the decoded video element.
function sample(
  stream: MediaStream,
  video: HTMLVideoElement,
  accept: (source: CanvasImageSource) => void,
) {
  const Processor = (
    window as typeof window & {
      MediaStreamTrackProcessor?: new (options: { track: MediaStreamTrack }) => {
        readable: ReadableStream<VideoFrame>;
      };
    }
  ).MediaStreamTrackProcessor;
  const track = stream.getVideoTracks()[0];
  let stopped = false;
  let reader: ReadableStreamDefaultReader<VideoFrame> | undefined;
  let timer: number | undefined;
  async function run() {
    if (Processor && track) {
      try {
        reader = new Processor({ track }).readable.getReader();
        let at = -Infinity;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (stopped) {
            value.close();
            break;
          }
          try {
            if (performance.now() - at >= 165) {
              at = performance.now();
              accept(value);
            }
          } finally {
            value.close();
          }
        }
      } catch {
        /* Fall back if the browser rejects this track type. */
      }
    }
    if (stopped) return;
    let last = -1;
    timer = window.setInterval(() => {
      const decoded = video.getVideoPlaybackQuality?.().totalVideoFrames || video.currentTime;
      if (decoded === last || video.readyState < 2 || video.paused || track?.muted) return;
      last = decoded;
      accept(video);
    }, 200);
  }
  void run();
  return () => {
    stopped = true;
    clearInterval(timer);
    void reader?.cancel().catch(() => {});
  };
}

export function useAnalysis(
  stream: MediaStream | null,
  video: RefObject<HTMLVideoElement | null>,
  pairing: string,
  names: string[],
  liveGame: number | undefined,
) {
  const [state, setState] = useState<Observation & { source?: MediaStream; pairing?: string }>({});
  const [observers] = useState(() => new Set<(reading: Observation) => void>());
  const manual = useRef<((stocks: [number, number], correct: boolean) => boolean) | undefined>(
    undefined,
  );
  const identity = useRef<CaptureIdentity>(undefined);
  const context = useRef({ names, liveGame });
  useEffect(() => {
    context.current = { names, liveGame };
  });
  useEffect(() => {
    const element = video.current;
    if (!element || !stream) return;
    const publish = (reading: Observation) => {
      setState({ ...reading, source: stream, pairing });
      for (const notify of observers) notify(reading);
    };
    let refs: Awaited<ReturnType<typeof fighterReferences>> = [];
    void fighterReferences()
      .then((result) => {
        refs = result;
      })
      .catch(() => {});
    let fighters = new FighterReader();
    let lastFighters: CaptureFrame['fighters'];
    const reader = new CaptureReader();
    const tags = new CaptureIdentity();
    identity.current = tags;
    let moments = new Moments();
    // A corrected live score can move the visible game number backwards.
    // Never reuse a previous game's identity or side confirmation.
    let roundId = 0;
    let game = 0;
    let active = false,
      tagOrder: Observation['tagOrder'];
    manual.current = (stocks, correct) => {
      if (correct) {
        if (!reader.correct(stocks)) return false;
        moments = new Moments();
        return true;
      }
      if (!reader.start(stocks)) return false;
      tags.reset();
      tagOrder = undefined;
      moments = new Moments();
      return true;
    };
    let last = performance.now();
    function clear(error: string) {
      reader.reset();
      tags.reset();
      active = false;
      tagOrder = undefined;
      moments = new Moments();
      publish({ error });
    }
    const watchdog = window.setInterval(() => {
      if (performance.now() - last > 2200) clear('Feed interrupted. Waiting for fresh frames.');
    }, 1000);
    const stop = sample(stream, element, (source) => {
      last = performance.now();
      try {
        const [w, h] = sourceSize(source);
        if (!h || Math.abs(w / h - 16 / 9) > 0.02) {
          clear('Choose an uncropped 16:9 feed.');
          return;
        }
        const reading = reader.read(source, last);
        if (!reading.stocks) {
          if (active) tags.nextGame();
          active = false;
          tagOrder = undefined;
        } else if (!active) {
          active = true;
          if (!reader.resumed) {
            fighters = new FighterReader();
            lastFighters = undefined;
            roundId++;
          }
        }
        if (reading.phase === 'playing') {
          game = context.current.liveGame ?? roundId;
          const order = tags.read(reader.pixels);
          tagOrder ??= order;
        }
        if (
          reader.pixels &&
          reading.phase === 'playing' &&
          reading.stocks &&
          reader.signal !== 'missing'
        )
          lastFighters = fighters.read(reader.pixels, refs, reading.stocks);
        const frame = {
          ...reading,
          game: active ? game : (context.current.liveGame ?? roundId + 1),
          fighters: active ? lastFighters : undefined,
        };
        publish({
          frame,
          signal: reader.signal,
          paused: reader.paused,
          suggested: reader.signal === 'ribbons' && !reading.stocks ? reader.suggested : undefined,
          roundId,
          tagOrder,
          ready: tags.ready,
          calibrated: tags.calibrated,
          ...moments.read(frame, last, context.current.names),
        });
      } catch {
        clear('Unable to read the game feed. Try another source.');
      }
    });
    return () => {
      stop();
      clearInterval(watchdog);
      identity.current = undefined;
      manual.current = undefined;
    };
  }, [stream, video, pairing, observers]);
  const result: Observation = state.source === stream && state.pairing === pairing ? state : {};
  return {
    ...result,
    observers,
    sourceId: stream?.id,
    startGame: (stocks: [number, number]) => manual.current?.(stocks, false) ?? false,
    correctStocks: (stocks: [number, number]) => manual.current?.(stocks, true) ?? false,
    calibrate: () => identity.current?.calibrate(),
  };
}
