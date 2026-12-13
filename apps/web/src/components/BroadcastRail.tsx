import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ResultMatch } from '../lib/broadcastResults';
import type { OverlaySidebar } from '../lib/obsCaptureLayout';
import { broadcastLadderLabel, type BroadcastLadderField } from '../lib/broadcastProgress';
import { BroadcastRecentSets } from './BroadcastRecentSets';
import { NemesisMark } from './NemesisMark';
import { Progress } from './ui/Progress';

export function BroadcastRail({
  eventName,
  sidebar,
  matches,
  qualification,
  recentCount,
  progress,
  reportingQr,
  showCameraOpening,
  ladder,
  ladderSeconds,
}: {
  eventName: string;
  sidebar: OverlaySidebar;
  matches: readonly ResultMatch[];
  qualification?: readonly BroadcastLadderField[];
  recentCount: number;
  progress: { label: string; complete: number; total: number };
  reportingQr: ReactNode;
  showCameraOpening: boolean;
  ladder?: { field: BroadcastLadderField; names: ReadonlyMap<string, string> };
  ladderSeconds: number;
}) {
  const [crowdedRail, setCrowdedRail] = useState(false);
  // Standings share the rail with both fixed-size openings: use the existing compact
  // identity/progress composition to leave more room for complete standings rows.
  const compactRail = crowdedRail || Boolean(ladder && reportingQr && showCameraOpening);
  const observeRail = useCallback(
    (rail: HTMLElement | null) => {
      if (!rail || compactRail) return;

      // Keep the composition stable once a crowded source needs the compact rail.
      const fit = () => {
        const last = rail.lastElementChild;
        if (!last || !rail.clientHeight) return;
        const content =
          last.classList.contains('broadcast-camera-slot') &&
          getComputedStyle(last).position === 'absolute'
            ? last.previousElementSibling
            : last;
        if (!content) return;
        const { bottom } = rail.getBoundingClientRect();
        const padding = parseFloat(getComputedStyle(rail).paddingBottom);
        if (content.getBoundingClientRect().bottom > bottom - padding + 1) setCrowdedRail(true);
      };
      const sizes = new ResizeObserver(fit);
      const observeChildren = () => {
        sizes.disconnect();
        sizes.observe(rail, { box: 'border-box' });
        for (const child of rail.children) sizes.observe(child, { box: 'border-box' });
        fit();
      };
      // The guest pass can appear or disappear after the event snapshot loads.
      const children = new MutationObserver(observeChildren);
      children.observe(rail, { childList: true });
      observeChildren();
      return () => {
        children.disconnect();
        sizes.disconnect();
      };
    },
    [compactRail],
  );
  const [showName, ...editionParts] = eventName.split(' · ');
  const edition = editionParts.join(' · ');
  return (
    <aside
      ref={observeRail}
      className={`broadcast-rail${reportingQr ? ' has-guest-pass' : ''}${compactRail ? ' is-compact' : ''}`}
      data-has-ladder={Boolean(ladder) || undefined}
    >
      {sidebar.eventIdentity ? (
        <>
          <div className="broadcast-club">
            <NemesisMark />
            <span>
              SMASH
              <br />
              CLUB
            </span>
          </div>
          <div className="broadcast-identity">
            <h1 title={eventName}>{showName}</h1>
            {edition && <span className="broadcast-edition">{edition}</span>}
          </div>
        </>
      ) : (
        <h1 className="visually-hidden">{eventName}</h1>
      )}
      {ladder ? (
        <BroadcastLadderRail
          key={`${ladder.field.division}:${ladder.field.poolIndex}`}
          {...ladder}
          seconds={ladderSeconds}
        />
      ) : (
        sidebar.recentResults === 'sidebar' && (
          <BroadcastRecentSets
            qualification={qualification}
            matches={matches}
            count={recentCount}
          />
        )
      )}
      {sidebar.eventProgress && (
        <div className="broadcast-progress">
          <span>{progress.label}</span>
          <strong>
            {String(progress.complete).padStart(2, '0')}
            <i>/{String(progress.total).padStart(2, '0')}</i>
          </strong>
          <Progress
            value={progress.complete}
            max={Math.max(1, progress.total)}
            label="Sets completed"
          />
          <small>SETS COMPLETE</small>
        </div>
      )}
      {reportingQr}
      {showCameraOpening && (
        <div className="broadcast-camera-slot">
          <div
            className="event-capture event-camera"
            role="region"
            aria-label="Transparent camera capture area"
          >
            <span className="camera-frame-label" aria-hidden="true">
              Camera
            </span>
          </div>
        </div>
      )}
    </aside>
  );
}

function BroadcastLadderRail({
  field,
  names,
  seconds,
}: {
  seconds: number;
  field: BroadcastLadderField;
  names: ReadonlyMap<string, string>;
}) {
  const list = useRef<HTMLOListElement>(null);
  const [visibleCount, setVisibleCount] = useState(0);
  const [offset, setOffset] = useState(0);
  const start = offset < field.standings.length ? offset : 0;
  const total = field.standings.length;
  useEffect(() => {
    if (visibleCount === 0 || visibleCount >= total) return;
    const timer = window.setTimeout(
      () => setOffset(start + visibleCount >= total ? 0 : start + visibleCount),
      seconds * 1000,
    );
    return () => window.clearTimeout(timer);
  }, [seconds, start, total, visibleCount]);
  const measurementKey = field.standings.map(({ id }) => `${id}:${names.get(id)}`).join('|');
  useLayoutEffect(() => {
    const node = list.current;
    if (!node) return;
    const measure = () => {
      const bottom = node.getBoundingClientRect().top + node.clientHeight;
      const count = Array.from(node.children).filter(
        (row) => row.getBoundingClientRect().bottom <= bottom + 0.5 && node.clientHeight > 0,
      ).length;
      setVisibleCount(count);
    };
    const resize = new ResizeObserver(measure);
    resize.observe(node);
    Array.from(node.children).forEach((row) => resize.observe(row));
    measure();
    return () => resize.disconnect();
  }, [measurementKey, start]);
  return (
    <section
      className="broadcast-ladder-rail"
      aria-label="Current ladder standings"
      aria-hidden={visibleCount === 0 || undefined}
      data-empty={visibleCount === 0 || undefined}
    >
      <div className="broadcast-rail-rule">LADDER</div>
      <p>{broadcastLadderLabel(field)}</p>
      <ol ref={list}>
        {field.standings.slice(start).map((row, index) => (
          <li
            key={row.id}
            aria-hidden={index >= visibleCount || undefined}
            data-overflow={index >= visibleCount || undefined}
          >
            <b>{row.place}</b>
            <strong>{names.get(row.id) ?? 'Player'}</strong>
          </li>
        ))}
      </ol>
    </section>
  );
}
