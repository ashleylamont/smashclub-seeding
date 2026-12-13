import { Select, SelectItem } from './ui/Select';
import { Switch } from './ui/Switch';
import { useId } from 'react';
import type { OverlaySidebar } from '../lib/obsCaptureLayout';
import {
  progressIntervals,
  type BroadcastPresentation,
  type ProgressContent,
} from '../lib/broadcastProgress';

export function BroadcastPresentationControls({
  mode,
  content,
  seconds,
  onMode,
  onContent,
  onSeconds,
}: {
  mode: BroadcastPresentation;
  content: ProgressContent;
  seconds: number;
  onMode: (mode: BroadcastPresentation) => void;
  onContent: (content: ProgressContent) => void;
  onSeconds: (seconds: number) => void;
}) {
  return (
    <>
      <label>
        Broadcast presentation
        <Select value={mode} onValueChange={(value) => onMode(value as BroadcastPresentation)}>
          <SelectItem value="gameplay">Gameplay overlay</SelectItem>
          <SelectItem value="auto">Automatic intermission when idle</SelectItem>
          <SelectItem value="progress">Tournament progress only</SelectItem>
          <SelectItem value="event">Follow event</SelectItem>
        </Select>
      </label>
      {mode === 'event' && (
        <p className="muted">The event organiser controls this source’s presentation.</p>
      )}
      <label>
        Intermission pages
        <Select value={content} onValueChange={(value) => onContent(value as ProgressContent)}>
          <SelectItem value="all">All pages</SelectItem>
          <SelectItem value="standings">Standings and brackets</SelectItem>
          <SelectItem value="recent">Recent results</SelectItem>
        </Select>
      </label>
      <label>
        Change progress page every
        <Select value={String(seconds)} onValueChange={(value) => onSeconds(Number(value))}>
          {progressIntervals.map((value) => (
            <SelectItem key={value} value={String(value)}>
              {value} seconds
            </SelectItem>
          ))}
        </Select>
      </label>
      <p className="muted">Reduced motion keeps pages manual.</p>
    </>
  );
}

export function BroadcastSidebarControls({
  sidebar,
  recentCount,
  qrUnavailable,
  hasLadder,
  onChange,
  onRecentCount,
}: {
  sidebar: OverlaySidebar;
  recentCount: number;
  qrUnavailable: boolean;
  hasLadder?: boolean;
  onChange: (sidebar: OverlaySidebar) => void;
  onRecentCount: (count: number) => void;
}) {
  const heading = useId();
  return (
    <section className="obs-capture-settings" aria-labelledby={heading}>
      <h3 id={heading}>Overlay sidebar</h3>
      <label className="ui-actions overlay-source-switch">
        <Switch
          checked={sidebar.eventIdentity}
          onCheckedChange={(eventIdentity) => onChange({ ...sidebar, eventIdentity })}
        />
        Club and event name
      </label>
      <label className="ui-actions overlay-source-switch">
        <Switch
          checked={sidebar.eventProgress}
          onCheckedChange={(eventProgress) => onChange({ ...sidebar, eventProgress })}
        />
        Sets completed
      </label>
      <label>
        Recent results list
        <Select
          value={sidebar.recentResults}
          onValueChange={(recentResults) =>
            onChange({
              ...sidebar,
              recentResults: recentResults as OverlaySidebar['recentResults'],
            })
          }
        >
          <SelectItem value="sidebar">Sidebar when it fits</SelectItem>
          <SelectItem value="ticker">Bottom ticker</SelectItem>
          <SelectItem value="hidden">Hide list</SelectItem>
        </Select>
      </label>
      {sidebar.recentResults !== 'hidden' && (
        <label>
          Recent gameplay results
          <Select value={recentCount} onValueChange={(value) => onRecentCount(Number(value))}>
            <SelectItem value={1}>1 set</SelectItem>
            <SelectItem value={2}>2 sets</SelectItem>
          </Select>
        </label>
      )}
      {hasLadder && (
        <>
          <label className="ui-actions overlay-source-switch">
            <Switch
              checked={sidebar.ladderStandings}
              onCheckedChange={(ladderStandings) => onChange({ ...sidebar, ladderStandings })}
            />
            Show ladder standings during play
          </label>
          <p className="muted">
            Standings appear for active ladder matches in landscape. Sidebar results move to the
            ticker.
          </p>
        </>
      )}
      <label className="ui-actions overlay-source-switch">
        <Switch
          checked={sidebar.guestQr}
          onCheckedChange={(guestQr) => onChange({ ...sidebar, guestQr })}
        />
        Show score-reporting QR on this source
      </label>
      {(!sidebar.guestQr || qrUnavailable) && (
        <p className="muted">
          {sidebar.guestQr &&
            'For a gameplay QR, publish the event and enable guest score reports and overlay sharing in Guest score reporting. '}
          Intermission codes open the public event page.
        </p>
      )}
    </section>
  );
}
