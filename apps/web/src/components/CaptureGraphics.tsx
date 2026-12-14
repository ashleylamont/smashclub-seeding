import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CaptureFrame } from '../lib/capture/types';
import { NemesisMark } from './NemesisMark';
import './CaptureGraphics.css';

type Side = 0 | 1;
const sides = [0, 1] as const;

function still() {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// Only the number is updated between readings. A missed read leaves the last
// clean value alone. A new game or stock mounts an entirely fresh counter.
function Damage({ damage, burst }: { damage: number | null; burst: number }) {
  const digits = useRef<HTMLSpanElement>(null);
  const value = useRef<number | null>(null);
  const target = useRef<number | null>(null);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  useLayoutEffect(() => {
    const host = digits.current;
    if (!host || damage === null || damage === target.current) return;
    cancelAnimationFrame(frame.current);
    const start = value.current;
    const delta = damage - (target.current ?? damage);
    target.current = damage;
    const write = (n: number) => {
      value.current = n;
      host.textContent = `${Math.round(n)}%`;
    };
    host.dataset.heat =
      damage >= 200
        ? 'tape'
        : damage >= 150
          ? 'critical'
          : damage >= 100
            ? 'hot'
            : damage >= 60
              ? 'warm'
              : 'cool';
    if (start === null || still()) {
      write(damage);
      return;
    }
    const force = Math.min(1, Math.max(delta / 24, burst / 45));
    const begin = performance.now();
    const tick = (time: number) => {
      const progress = Math.max(0, Math.min(1, (time - begin) / (90 + 95 * force)));
      write(damage - (damage - start) * (1 - progress) ** 2);
      if (progress < 1) frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    if (delta <= 0) return;
    host.getAnimations().forEach((effect) => effect.cancel());
    host.animate(
      [
        { transform: 'scale(1)' },
        { transform: `scale(${1.05 + force * 0.26}) rotate(${-force * 7}deg)`, offset: 0.23 },
        { transform: 'scale(.94)', offset: 0.63 },
        { transform: 'none' },
      ],
      { duration: 220 + force * 180, easing: 'ease-out' },
    );
    if (force > 0.56) {
      host.nextElementSibling?.animate(
        [
          { opacity: 0.9, transform: 'scale(.2)' },
          { opacity: 0.8, transform: 'scale(.94)', offset: 0.33 },
          { opacity: 0, transform: 'scale(1.42) rotate(10deg)' },
        ],
        { duration: 360, easing: 'ease-out' },
      );
    }
  }, [damage, burst]);
  return (
    <span className="capture-damage">
      <span ref={digits} />
      <i aria-hidden />
    </span>
  );
}

export function CaptureMeter({ frame, side }: { frame: CaptureFrame; side: Side }) {
  const count = frame.stocks?.[side];
  const previous = useRef({ count, game: frame.game });
  const rack = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const prior = previous.current;
    previous.current = { count, game: frame.game };
    if (
      !rack.current ||
      count === undefined ||
      prior.game !== frame.game ||
      prior.count !== count + 1 ||
      still()
    )
      return;
    const chip = rack.current.children[count];
    chip?.animate(
      [
        { background: '#fff6d5', transform: 'scale(1.35)' },
        {
          background: 'var(--side-color)',
          transform: 'translateY(-42%) rotate(22deg)',
          offset: 0.26,
        },
        {
          transform: `translate(${side ? '-' : ''}165%,202%) rotate(255deg)`,
          opacity: 0,
          offset: 0.8,
        },
        { transform: 'none', opacity: 0, offset: 0.81 },
        { opacity: 1 },
      ],
      { duration: 670, easing: 'ease-in' },
    );
    rack.current.animate([{ translate: '0 25%' }, { translate: '0 -16%' }, { translate: '0 0' }], {
      duration: 265,
      easing: 'ease-out',
    });
  }, [count, frame.game, side]);
  if (count === undefined || (frame.phase !== 'playing' && frame.phase !== 'finished')) return null;
  return (
    <span
      className="capture-meter"
      data-count={count}
      data-victory={(frame.phase === 'finished' && frame.winner === side) || undefined}
    >
      {frame.phase === 'playing' && count > 0 && (
        <Damage
          key={`${frame.game}-${count}`}
          damage={frame.damage?.[side] ?? null}
          burst={frame.burst?.[side] ?? 0}
        />
      )}
      <span
        className="capture-stocks"
        ref={rack}
        role="img"
        aria-label={`${count} ${count === 1 ? 'stock' : 'stocks'} remaining`}
      >
        {[0, 1, 2].map((n) => (
          <i key={n} data-gone={n >= count || undefined} />
        ))}
      </span>
    </span>
  );
}

type Reaction = { kind: string; detail: string; title: string; lost?: Side };
type Tracker = { frame: CaptureFrame; deficit: boolean; reaction?: Reaction };

// A second loss on the opposite side while the first call is visible is a trade.
// A cinematic zoom can trigger a reaction but never awards the game.
function nextReaction(
  { frame: before, deficit, reaction }: Tracker,
  frame: CaptureFrame,
): Reaction | undefined {
  const { stocks } = frame;
  if (frame.phase !== 'playing' || !stocks || !before.stocks) return;
  const drops = sides.filter((i) => stocks[i] < before.stocks![i]);
  if (drops.length) {
    const side = drops[0];
    if (stocks.includes(0)) return { kind: 'impact', detail: 'Stock', title: 'KO!' };
    if (deficit && stocks.every((n) => n === 1))
      return { kind: 'rally', detail: 'Down 3–1', title: 'All square' };
    if (drops.length === 2 || (reaction?.lost !== undefined && reaction.lost !== side))
      return { kind: 'trade', detail: 'Stock trade', title: 'One each!' };
    if (stocks.every((n) => n === 1)) return;
    return {
      kind: 'loss',
      lost: side,
      detail: `P${side + 1} down to`,
      title: stocks[side] === 1 ? 'Last stock' : 'Two stocks',
    };
  }
  if (frame.finishZoom && !before.finishZoom)
    return { kind: 'impact', detail: 'Big hit', title: 'Launch!' };
  for (const i of sides) {
    const damage = frame.damage?.[i],
      prior = before.damage?.[i];
    if (damage == null || prior == null) continue;
    if (prior < 200 && damage >= 200)
      return { kind: 'held', detail: '200% club', title: 'Still here!' };
    const burst = frame.burst?.[i] ?? 0;
    if (burst >= 40 && (before.burst?.[i] ?? 0) < 40)
      return { kind: 'burst', detail: '4s burst', title: `+${Math.round(burst)}%` };
    if (prior < 150 && damage >= 150)
      return { kind: 'danger', detail: `P${i + 1} at ${Math.round(damage)}%`, title: 'Danger!' };
  }
  return reaction;
}

function LiveCall({ frame }: { frame: CaptureFrame }) {
  const down = Boolean(frame.stocks?.includes(3) && frame.stocks.includes(1));
  const [tracker, setTracker] = useState<Tracker>({ frame, deficit: down });
  if (tracker.frame !== frame)
    setTracker({ frame, deficit: tracker.deficit || down, reaction: nextReaction(tracker, frame) });
  const { reaction } = tracker;
  useEffect(() => {
    if (!reaction) return;
    const timer = window.setTimeout(
      () =>
        setTracker((current) =>
          current.reaction === reaction ? { ...current, reaction: undefined } : current,
        ),
      2350,
    );
    return () => window.clearTimeout(timer);
  }, [reaction]);

  const game = `Game ${frame.game}`;
  const finalStock = frame.stocks?.every((n) => n === 1);
  const cue =
    frame.phase === 'finished' && frame.winner != null
      ? {
          kind: 'win',
          detail: game,
          title: frame.stocks?.[frame.winner] === 3 ? 'Three-stock' : `P${frame.winner + 1} wins`,
        }
      : (reaction ??
        (finalStock
          ? { kind: 'last', detail: 'One each', title: 'Last stock' }
          : { kind: 'live', detail: '', title: game }));
  return (
    <span className="capture-call" data-kind={cue.kind}>
      <span key={cue.kind}>
        {cue.detail && <small>{cue.detail}</small>}
        <span>{cue.title}</span>
      </span>
    </span>
  );
}

export function CaptureCall({ frame }: { frame: CaptureFrame }) {
  if (frame.phase === 'waiting' || frame.phase === 'intro')
    return <span className="broadcast-match-versus">VS</span>;
  return <LiveCall key={frame.game} frame={frame} />;
}

interface SettledPicks {
  id: string;
  winner: string;
  score: string;
  correct: string[];
  missed: string[];
  correctCount: number;
  missedCount: number;
}
interface Props {
  frame?: CaptureFrame;
  matchId?: string;
  names: [string, string];
  caption: string;
  picks?: SettledPicks;
}

function Pickers({ label, names, count }: { label: string; names: string[]; count: number }) {
  const selected = names.slice(0, 3);
  return (
    <div className="capture-voters">
      <strong>
        {label} · {count}
      </strong>
      {selected.map((name, i) => (
        <span key={i}>{name}</span>
      ))}
      {count > selected.length && selected.length > 0 && <small>+{count - selected.length}</small>}
    </div>
  );
}

function Verdict({ picks }: { picks: SettledPicks }) {
  const { winner, score, correct, missed, correctCount, missedCount } = picks;
  if (!correctCount && !missedCount)
    return (
      <div className="capture-verdict capture-set-winner">
        <div>
          <span>Set winner</span>
          <span>{score}</span>
        </div>
        <div>{winner}</div>
      </div>
    );
  const call =
    correctCount === 0
      ? 'Nobody called it!'
      : missedCount === 0
        ? 'Unanimous!'
        : correctCount === missedCount
          ? 'Split room!'
          : correctCount < missedCount
            ? 'Against the odds!'
            : 'The room called it!';
  return (
    <div className="capture-verdict">
      <div>
        <span>Crowd picks</span>
        <strong>{winner}</strong>
        <span>{score}</span>
      </div>
      <div>{call}</div>
      <Pickers label="Called it" names={correct} count={correctCount} />
      <Pickers label="Missed it" names={missed} count={missedCount} />
    </div>
  );
}

function Intro({ names, caption }: Pick<Props, 'names' | 'caption'>) {
  return (
    <div className="capture-intro">
      {sides.map((side) => (
        <div className="capture-lane" key={side}>
          <span aria-hidden>P{side + 1}</span>
          <strong
            style={{ fontSize: `${Math.min(9, Math.max(2.25, 62 / names[side].length))}cqw` }}
          >
            {names[side]}
          </strong>
        </div>
      ))}
      <span className="capture-mark">
        <NemesisMark />
        Smash Club
      </span>
      <span className="capture-vs">VS</span>
      {caption && <span className="capture-billing">{caption}</span>}
    </div>
  );
}

// Pieces launch from the two lower corners, travelling at different depths.
// One canvas avoids animating a separate DOM layer for each piece of foil.
function Shower() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || still()) return;
    const foil = Array.from({ length: 96 }, (_, i) => ({
      direction: i % 2 === 0 ? 1 : -1,
      angle: Math.random() * 6.28,
      delay: Math.random() * 0.62,
      lift: 750 + Math.random() * 500,
      speed: 120 + Math.random() * 690,
      depth: 0.45 + Math.random() * 0.75,
      color: ['#ff8175', '#ffd45d', '#fef7ec', '#8cdaff'][i % 4],
    }));
    let tick = 0;
    const start = performance.now();
    const draw = (now: number) => {
      ctx.clearRect(0, 0, 960, 540);
      const seconds = (now - start) / 1000;
      if (still() || seconds > 4.2) return;
      for (const p of foil) {
        const t = seconds - p.delay;
        if (t < 0) continue;
        const spin = p.angle + p.direction * t * 9 * p.depth;
        const x =
          480 +
          p.direction * (p.speed * (1 - Math.exp(-1.4 * t)) - 450 + Math.sin(spin * 0.4) * t * 16);
        const y =
          525 + 215 * t - ((p.lift + 215) * (1 - Math.exp(-1.85 * t))) / 1.85 + Math.sin(spin) * 5;
        if (y > 560) continue;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(spin * 0.6);
        const tilt = Math.sin(spin);
        ctx.scale(p.depth, p.depth * tilt);
        ctx.fillStyle = tilt > 0 ? p.color : '#fff4cc';
        ctx.fillRect(-7, -4, 14, 8);
        ctx.fillStyle = '#fff8';
        ctx.fillRect(-7, -4, 14, 2);
        ctx.restore();
      }
      tick = requestAnimationFrame(draw);
    };
    tick = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(tick);
  }, []);
  return <canvas width="960" height="540" ref={canvas} aria-hidden />;
}

export function CaptureGraphics({ frame, matchId, names, caption, picks }: Props) {
  const phase = frame?.phase;
  const game = frame?.game;
  const pickId = picks?.id;
  const setOnly = picks && picks.correctCount + picks.missedCount === 0;
  const [prior, setPrior] = useState({ matchId, phase, game, pickId });
  const [scene, setScene] = useState<'intro' | 'win' | 'picks' | undefined>(
    pickId && !matchId ? 'picks' : undefined,
  );

  // Only edges get an entrance. Opening or refreshing an active overlay
  // does not obscure gameplay. Yield immediately to the real versus screen.
  if (
    prior.matchId !== matchId ||
    prior.phase !== phase ||
    prior.game !== game ||
    prior.pickId !== pickId
  ) {
    setPrior({ matchId, phase, game, pickId });
    if (!matchId) setScene(pickId ? 'picks' : undefined);
    else if (prior.matchId !== matchId)
      setScene(!phase || phase === 'waiting' ? 'intro' : undefined);
    else if (phase === 'finished' && prior.phase === 'playing' && prior.game === game)
      setScene('win');
    else if (
      (scene === 'intro' && Boolean(phase) && phase !== 'waiting') ||
      (scene === 'win' && phase !== 'finished')
    )
      setScene(undefined);
  }
  useEffect(() => {
    if (!scene) return;
    const timer = window.setTimeout(
      () => setScene(undefined),
      scene === 'picks' ? (setOnly ? 10500 : 7200) : scene === 'intro' ? 4500 : 4300,
    );
    return () => window.clearTimeout(timer);
  }, [scene, matchId, pickId, setOnly]);
  const intro = scene === 'intro';
  const showPicks = scene === 'picks' && picks;
  const winning = scene === 'win' && frame?.winner != null ? names[frame.winner] : null;
  if (!intro && !winning && !showPicks) return null;
  return (
    <div className="capture-scene" role="status" key={matchId ?? pickId}>
      {intro && <Intro names={names} caption={caption} />}
      {winning && (
        <div className="capture-win">
          <small>Game {game} winner</small>
          <strong style={{ fontSize: `${Math.min(8.2, Math.max(2.6, 112 / winning.length))}cqw` }}>
            {winning}
          </strong>
        </div>
      )}
      {showPicks && <Verdict picks={picks} />}
      {(showPicks || winning) && <Shower />}
    </div>
  );
}
