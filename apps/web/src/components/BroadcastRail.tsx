import { useCallback, useState, type ReactNode } from 'react';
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
  recentCount,
  progress,
  reportingQr,
  showCameraOpening,
  ladder,
}: {
  eventName: string;
  sidebar: OverlaySidebar;
  matches: readonly ResultMatch[];
  recentCount: number;
  progress: { label: string; complete: number; total: number };
  reportingQr: ReactNode;
  showCameraOpening: boolean;
  ladder?: { field: BroadcastLadderField; names: ReadonlyMap<string, string> };
}) {
  const [compactRail, setCompactRail] = useState(false);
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
        if (content.getBoundingClientRect().bottom > bottom - padding + 1) setCompactRail(true);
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
        <BroadcastLadderRail {...ladder} />
      ) : (
        sidebar.recentResults === 'sidebar' && (
          <BroadcastRecentSets matches={matches} count={recentCount} />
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
}: {
  field: BroadcastLadderField;
  names: ReadonlyMap<string, string>;
}) {
  return (
    <section className="broadcast-ladder-rail" aria-label="Current ladder standings">
      <div className="broadcast-rail-rule">LADDER · TOP 3</div>
      <p>{broadcastLadderLabel(field)}</p>
      <ol>
        {field.standings.slice(0, 3).map((row) => (
          <li key={row.id}>
            <b>{row.place}</b>
            <strong>{names.get(row.id) ?? 'Player'}</strong>
          </li>
        ))}
      </ol>
    </section>
  );
}
