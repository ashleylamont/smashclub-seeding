import { matchPresentation, recordedScoreText } from '../../lib/matchPresentation';
import { useState, type ReactNode, type Ref } from 'react';
import { useLocation } from '@tanstack/react-router';
import { Disclosure } from '../../components/ui/Disclosure';
import { Button } from '../../components/ui/Button';
import { Notice } from '../../components/ui/Feedback';
import { Input } from '../../components/ui/Input';
import { Field } from '../../components/ui/Field';
import { Select, SelectItem } from '../../components/ui/Select';
import { ConfirmCancel, ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { authClient } from '../../lib/auth';
import { returnCallControlId } from '../../lib/opsWorkspace';
import type { Command, Overview, Desk, Run } from './dispatchTypes';
import { namedStationStart, type DispatchCommandController } from './dispatchCommand';
import type { StartPairing } from './pairingDispatch';

type MatchControl = Extract<Command, { kind: 'matchControl' }>;
export function DispatchConfirmation({ text }: { text?: string }) {
  return (
    <div
      aria-live="polite"
      aria-atomic="true"
      className={text ? 'dispatch-confirmation' : 'visually-hidden'}
    >
      {text && (
        <Notice tone="success" live={false}>
          {text}
        </Notice>
      )}
    </div>
  );
}

export function ActiveCall({
  match,
  desk,
  dispatch,
  disabled,
  onMatch,
}: {
  match: Overview['matches'][number];
  desk: Desk;
  dispatch: DispatchCommandController;
  disabled: boolean;
  onMatch: (id: string) => void;
}) {
  const location = desk.stations.find((s) => s.id === match.stationId)?.name ?? match.callLocation;
  const liveScore = recordedScoreText({
    score1: match.liveScore1 ?? null,
    score2: match.liveScore2 ?? null,
  });
  return (
    <article className="dispatch-row" data-match-id={match.id}>
      <div className="dispatch-active-heading">
        <h4>{matchPresentation(match).title}</h4>
        {liveScore && <strong>Live {liveScore}</strong>}
      </div>
      <small>
        {match.label}
        {location && ` · ${location}`}
      </small>
      <div className="ops-match-actions">
        <ActiveCallControls
          match={match}
          resourceRevision={desk.resourceRevision}
          dispatch={dispatch}
          disabled={disabled}
          size="small"
          returnControlId={returnCallControlId(match.id)}
        >
          <Button size="small" disabled={disabled} onClick={() => onMatch(match.id)}>
            Enter score
          </Button>
        </ActiveCallControls>
      </div>
    </article>
  );
}

export function ActiveCallControls({
  match,
  resourceRevision,
  dispatch,
  disabled,
  size,
  returnControlId,
  children,
}: {
  match: Overview['matches'][number];
  resourceRevision: number;
  dispatch: DispatchCommandController;
  disabled: boolean;
  size?: 'small';
  returnControlId?: string;
  children?: ReactNode;
}) {
  const visit = useLocation({ select: ({ href, state }) => `${state.__TSR_key ?? ''}:${href}` });
  const { data: session } = authClient.useSession();
  // The workspace keeps inactive tabs mounted. Scope the dialog to this visit and pairing.
  const releaseScope = JSON.stringify([
    visit,
    session?.session.id,
    match.eventPlanId,
    match.id,
    match.stationId,
    match.player1Id,
    match.player2Id,
  ]);
  const release: MatchControl = {
    kind: 'matchControl',
    matchId: match.id,
    expectedRevision: match.revision,
    expectedResourceRevision: resourceRevision,
    status: 'ready',
    stationId: null,
    reason: null,
  };
  return (
    <>
      {children}
      {match.started ? (
        <ReleaseCapacityButton
          key={releaseScope}
          command={release}
          dispatch={dispatch}
          disabled={disabled}
          size={size}
        />
      ) : (
        <Button
          id={returnControlId}
          size={size}
          disabled={disabled}
          onClick={() => void dispatch.run({ ...release, onlyIfUntaken: true })}
        >
          Return untaken call
        </Button>
      )}
    </>
  );
}

function ReleaseCapacityButton({
  command,
  dispatch,
  disabled,
  size,
}: {
  command: MatchControl;
  dispatch: DispatchCommandController;
  disabled: boolean;
  size?: 'small';
}) {
  // Keep the revisions from the click so a subsequent resource change is checked by the server.
  const [reviewed, setReviewed] = useState<MatchControl | null>(null);
  const open = () => {
    const prior = dispatch.retryCommand();
    if (
      prior?.kind === 'matchControl' &&
      prior.releaseReason !== undefined &&
      prior.status === 'ready' &&
      prior.matchId === command.matchId &&
      prior.expectedRevision === command.expectedRevision &&
      prior.expectedResourceRevision === command.expectedResourceRevision
    )
      setReviewed(prior);
    else setReviewed(command);
  };
  const reason = reviewed?.releaseReason?.trim();
  return (
    <>
      <Button size={size} disabled={disabled} onClick={open}>
        Release capacity
      </Button>
      {reviewed && (
        <ConfirmDialog
          title="Release match capacity"
          description="This frees the setup for another match. Actual play and live scores remain recorded. The reason is visible to organisers in History."
          open
          onOpenChange={(open) => {
            if (!open) setReviewed(null);
          }}
        >
          <Field
            label="Reason for release"
            required
            maxLength={200}
            value={reviewed.releaseReason ?? ''}
            onChange={(event) => setReviewed({ ...reviewed, releaseReason: event.target.value })}
          />
          <div className="modal-actions">
            <ConfirmCancel />
            <Button
              variant="primary"
              disabled={!reason}
              onClick={() => {
                if (!reason) return;
                setReviewed(null);
                void dispatch.run({ ...reviewed, releaseReason: reason });
              }}
            >
              Confirm release
            </Button>
          </div>
        </ConfirmDialog>
      )}
    </>
  );
}

export function ReadyCall({
  match,
  row,
  desk,
  run,
  disabled,
  starting,
  dispatchButtonRef,
  onDispatch,
  onMatch,
  onReviewReports,
  previous,
  afterNext,
  last,
}: {
  match: Overview['matches'][number];
  row: Desk['queue'][number];
  desk: Desk;
  run: Run;
  disabled: boolean;
  starting?: 'ordinary' | 'named';
  dispatchButtonRef: Ref<HTMLButtonElement>;
  onDispatch: (command: StartPairing, title: string, source: HTMLButtonElement) => void;
  onMatch: (id: string) => void;
  onReviewReports: () => void;
  previous?: string;
  afterNext: string | null;
  last: boolean;
}) {
  const [station, setStation] = useState(''),
    [location, setLocation] = useState('');
  const title = matchPresentation(match).title;
  const callingOrdinary = starting === 'ordinary';
  const startingNamed = starting === 'named';
  const ordinaryDisabled = disabled || !row.canDispatchOrdinary;
  const [expanded, setExpanded] = useState(false);
  const ordinaryCall = (
    <Button
      ref={dispatchButtonRef}
      variant="primary"
      aria-disabled={callingOrdinary || undefined}
      disabled={ordinaryDisabled && !callingOrdinary}
      onClick={(event) => {
        if (ordinaryDisabled) return;
        onDispatch(
          {
            kind: 'dispatch',
            matchId: match.id,
            stationId: null,
            expectedRevision: match.revision,
            expectedResourceRevision: desk.resourceRevision,
            expectedOrdinaryCapacity: desk.capacity,
            callLocation: location.trim() || null,
            callOnly: true,
          },
          title,
          event.currentTarget,
        );
      }}
    >
      {callingOrdinary ? 'Calling…' : 'Call match'}
    </Button>
  );
  const namedDisabled = disabled || !station || !row.eligibleStationIds.includes(station);
  return (
    <article className="dispatch-row dispatch-candidate" data-match-id={match.id}>
      <div className="dispatch-ready-heading">
        <div>
          <h4>{title}</h4>
          <small>
            {match.label}
            {row.reason === 'TO order' && ' · TO order'}
            {row.state !== 'ready' && ' · Waiting'}
          </small>
        </div>
      </div>
      {row.reasons.length > 0 && <p>{row.reasons.map((r) => r.message).join(' ')}</p>}
      {row.reasons.some((reason) => reason.code === 'score_review_pending') && (
        <Button size="small" onClick={onReviewReports}>
          Review submitted score
        </Button>
      )}
      <div className="dispatch-secondary">
        {!expanded && ordinaryCall}
        <Disclosure
          onOpenChange={setExpanded}
          title={location.trim() ? `Location · ${location.trim()}` : 'Call options'}
          mountWhenClosed={false}
        >
          <div className="dispatch-call-controls">
            <label>
              Call location (optional)
              <Input
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                maxLength={100}
                placeholder="Near the window"
              />
            </label>
            {expanded && ordinaryCall}
          </div>
          {desk.stations.some((s) => s.reserved) && (
            <div className="dispatch-call-controls">
              <label>
                Named station
                <Select value={station} onValueChange={setStation}>
                  <SelectItem value="">Choose named station</SelectItem>
                  {desk.stations
                    .filter((s) => s.reserved)
                    .map((s) => (
                      <SelectItem
                        key={s.id}
                        value={s.id}
                        disabled={!row.eligibleStationIds.includes(s.id)}
                      >
                        {s.name}
                        {!s.enabled ? ' · unavailable' : s.currentMatchId ? ' · in use' : ''}
                      </SelectItem>
                    ))}
                </Select>
              </label>
              <Button
                ref={dispatchButtonRef}
                aria-disabled={startingNamed || undefined}
                disabled={namedDisabled && !startingNamed}
                onClick={(event) => {
                  if (namedDisabled) return;
                  onDispatch(
                    namedStationStart(match.id, station, match.revision, desk.resourceRevision),
                    title,
                    event.currentTarget,
                  );
                }}
              >
                {startingNamed ? 'Starting named station…' : 'Start named station'}
              </Button>
            </div>
          )}
          <div className="ops-match-actions">
            <Button
              size="small"
              disabled={disabled || !previous}
              onClick={() =>
                void run({
                  kind: 'queueMove',
                  matchId: match.id,
                  beforeMatchId: previous!,
                  expectedQueueRevision: desk.queueRevision,
                })
              }
            >
              Move up
            </Button>
            <Button
              size="small"
              disabled={disabled || last}
              onClick={() =>
                void run({
                  kind: 'queueMove',
                  matchId: match.id,
                  beforeMatchId: afterNext,
                  expectedQueueRevision: desk.queueRevision,
                })
              }
            >
              Move down
            </Button>
            <Button size="small" disabled={disabled} onClick={() => onMatch(match.id)}>
              Enter score
            </Button>
          </div>
        </Disclosure>
      </div>
    </article>
  );
}
