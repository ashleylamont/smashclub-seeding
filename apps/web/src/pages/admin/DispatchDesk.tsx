import { ActiveCall, DispatchConfirmation, ReadyCall } from './DispatchCall';
import { UntakenCallRecovery, type UntakenCallDesk } from './UntakenCallRecovery';
import type { Desk, Overview } from './dispatchTypes';
import type { DispatchCommandController } from './dispatchCommand';
import { useImperativeHandle, useRef, useState, type Ref } from 'react';

import { Button } from '../../components/ui/Button';
import { Disclosure } from '../../components/ui/Disclosure';
import { Notice } from '../../components/ui/Feedback';
import { Input } from '../../components/ui/Input';
import { Select, SelectItem } from '../../components/ui/Select';
import { DispatchShortcuts } from './DispatchShortcuts';
import { dispatchShortcut, focusDispatchTarget } from './dispatchKeyboard';
import { usePairingDispatch } from './pairingDispatch';
import { OpsMatchSummary } from './OpsMatchSummary';
import { matchPresentation, recordedScoreText } from '../../lib/matchPresentation';
import './DispatchDesk.css';

export type DispatchDeskNavigation = { goToReadyQueue: () => boolean; revealCalls: () => void };

type DispatchDeskProps = {
  data: Overview;
  dispatch: DispatchCommandController;
  interrupted: boolean;
  callDesk: UntakenCallDesk;
  onMatch: (id: string) => void;
  onReviewReports: () => void;
  onSetup: () => void;
  shortcutsActive: boolean;
  focusScore: () => boolean;
  navigationRef: Ref<DispatchDeskNavigation>;
};

export function DispatchDesk({
  data,
  dispatch,
  interrupted,
  callDesk,
  onMatch,
  onReviewReports,
  onSetup,
  shortcutsActive,
  focusScore,
  navigationRef,
}: DispatchDeskProps) {
  const [search, setSearch] = useState('');
  const [view, setView] = useState('ready');
  const [category, setCategory] = useState('');
  const [limit, setLimit] = useState(12);
  const pairingsHeading = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const { starting, confirmationText, dispatchButtonRef, startPairing } = usePairingDispatch({
    planId: data.plan.id,
    desk: data.operatorDispatch,
    dispatch,
    active: shortcutsActive,
    heading: pairingsHeading,
  });
  const changeView = (value: string) => {
    setView(value);
    setLimit(12);
  };
  const goToReadyQueue = () => {
    if (!pairingsHeading.current) return false;
    setCategory('');
    if (category === 'complete' || category === 'playing') setSearch('');
    if (view !== 'ready') changeView('ready');
    return focusDispatchTarget(pairingsHeading.current);
  };
  useImperativeHandle(navigationRef, () => ({
    goToReadyQueue,
    revealCalls: () => setCategory(''),
  }));
  if (data.operatorDispatch?.mode !== 'shared') return null;
  const desk = data.operatorDispatch;
  const { busy, error, run } = dispatch;
  const activeMatches = data.matches.filter((match) => match.status === 'playing');
  const matchesById = new Map(data.matches.map((match) => [match.id, match]));
  const queue = desk.queue.flatMap((row) => {
    const match = matchesById.get(row.matchId);
    return match ? [{ match, row }] : [];
  });
  const queuePairings = queue.filter(({ match }) => match.status === 'ready');
  const heldPairings = queue.filter(({ match }) => match.status === 'blocked');
  const filter = category || view;
  const callable = new Set(
    queuePairings.filter(({ row }) => row.state === 'ready').map(({ match }) => match.id),
  );
  const finished = data.matches.filter((match) => match.status === 'complete');
  const pairingsInView = queuePairings.filter(
    ({ row }) =>
      filter === 'all' || (filter === 'ready' ? row.state === 'ready' : row.state === 'blocked'),
  );
  const inSearch = (match: Overview['matches'][number]) =>
    `${match.player1Name} ${match.player2Name} ${match.label}`
      .toLowerCase()
      .includes(search.toLowerCase());
  const visiblePairings = pairingsInView.filter(({ match }) => inSearch(match));
  const activeRows = queue.filter(
    ({ row, match }) => ['called', 'playing'].includes(row.state) && (!category || inSearch(match)),
  );
  const heldRows = heldPairings.filter(({ match }) => !category || inSearch(match));
  const activeCalls = activeRows.length ? (
    activeRows.map(({ match }) => (
      <ActiveCall
        key={match.id}
        match={match}
        desk={desk}
        dispatch={dispatch}
        disabled={busy}
        onMatch={onMatch}
      />
    ))
  ) : (
    <p role={category ? 'status' : undefined}>
      {category && search ? 'No active pairings match this search.' : 'No matches playing now.'}
    </p>
  );
  const heldMatches = heldRows.map(({ match, row }) => (
    <div key={match.id} className="dispatch-row">
      <strong>
        {match.player1Name} vs {match.player2Name}
      </strong>
      <p>{row.reasons.map((r) => r.message).join(' ')}</p>
      <Button disabled={busy} onClick={() => onMatch(match.id)}>
        Review {match.label}
      </Button>
    </div>
  ));
  const emptyMessage = queueEmptyMessage(
    filter,
    pairingsInView.length + (category === 'waiting' ? heldPairings.length : 0),
    queuePairings.length,
    heldPairings.length,
  );
  return (
    <section className="dispatch-desk" aria-label="TO match queue">
      {error && (
        <p role="alert" className="banner banner-danger">
          {error}
        </p>
      )}
      <div className="dispatch-head">
        <OrdinaryCapacitySummary desk={desk} data={data} />
        <Button size="small" onClick={onSetup}>
          Capacity and named stations
        </Button>
      </div>
      <OpsMatchSummary
        matches={[...queue.map(({ match }) => match), ...finished]}
        callable={callable}
        filter={category}
        onSelect={(status) => {
          setCategory(status === category ? '' : status);
          setLimit(12);
        }}
      />
      <div className="dispatch-lanes">
        <section className="card dispatch-pairings">
          <div className="dispatch-pairings-heading">
            <h3
              ref={pairingsHeading}
              tabIndex={-1}
              aria-keyshortcuts={dispatchShortcut('readyQueue')}
            >
              {category ? categoryTitles[category] : 'Pairings'}
            </h3>
            <DispatchShortcuts
              active={shortcutsActive}
              actions={{
                findPairing: () => focusDispatchTarget(searchInput.current),
                focusScore,
                readyQueue: goToReadyQueue,
              }}
            />
            {category ? (
              <Button
                size="small"
                onClick={() => {
                  setCategory('');
                  focusDispatchTarget(pairingsHeading.current);
                }}
              >
                Show full queue
              </Button>
            ) : (
              <Button
                size="small"
                className="dispatch-playing-jump"
                onClick={() => focusDispatchTarget(document.getElementById('active-pairings'))}
              >
                On floor ({activeMatches.length})
              </Button>
            )}
          </div>
          <DispatchConfirmation text={confirmationText} />
          <PairingFilters
            search={search}
            searchInput={searchInput}
            view={category ? '' : view}
            onSearchChange={(value) => {
              setSearch(value);
              setLimit(12);
            }}
            onViewChange={changeView}
          />
          {interrupted && (
            <Notice tone="warning" live={false}>
              Showing the last loaded queue. Calling, scoring and reordering are paused.
            </Notice>
          )}
          {category === 'playing' ? (
            <div className="dispatch-playing">{activeCalls}</div>
          ) : category === 'complete' ? (
            <DispatchResults matches={finished.filter(inSearch)} onMatch={onMatch} />
          ) : (
            <>
              <ol className="dispatch-list" hidden={!visiblePairings.length}>
                {visiblePairings.slice(0, limit).map((pairing) => {
                  const { match, row } = pairing;
                  const index = queuePairings.indexOf(pairing);
                  return (
                    <li key={match.id}>
                      <ReadyCall
                        match={match}
                        row={row}
                        desk={desk}
                        run={run}
                        disabled={busy}
                        starting={starting?.matchId === match.id ? starting.action : undefined}
                        dispatchButtonRef={dispatchButtonRef}
                        onDispatch={(command, title, source) =>
                          void startPairing(command, title, source)
                        }
                        onMatch={onMatch}
                        onReviewReports={onReviewReports}
                        previous={queuePairings[index - 1]?.match.id}
                        afterNext={queuePairings[index + 2]?.match.id ?? null}
                        last={index === queuePairings.length - 1}
                      />
                    </li>
                  );
                })}
              </ol>
              {visiblePairings.length > limit && (
                <Button onClick={() => setLimit(limit + 12)}>Show more pairings</Button>
              )}
              {!visiblePairings.length && !(category === 'waiting' && heldRows.length > 0) && (
                <p role="status">
                  {category === 'waiting' && !search ? 'No matches waiting.' : emptyMessage}
                </p>
              )}
              {category === 'waiting' && heldMatches}
            </>
          )}
        </section>
        {!category && (
          <section className="card dispatch-playing" id="active-pairings" tabIndex={-1}>
            <h3>Playing now</h3>
            {activeCalls}
          </section>
        )}
      </div>
      {!category && heldPairings.length > 0 && (
        <Disclosure title="Held matches and unresolved opponents" className="card">
          {heldMatches}
        </Disclosure>
      )}
      <DispatchAvailability
        data={data}
        desk={desk}
        dispatch={dispatch}
        callDesk={callDesk}
        activeMatches={activeMatches}
      />
    </section>
  );
}

const categoryTitles: Record<string, string> = {
  playing: 'Playing now',
  ready: 'Ready to start',
  waiting: 'Waiting',
  complete: 'Finished',
};

function DispatchResults({
  matches,
  onMatch,
}: {
  matches: Overview['matches'];
  onMatch: (id: string) => void;
}) {
  if (!matches.length) return <p role="status">No finished matches in this view.</p>;
  const updated = (match: Overview['matches'][number]) =>
    match.resultUpdatedAt ? Date.parse(match.resultUpdatedAt) || 0 : 0;
  const newestFirst = matches.toSorted((a, b) => updated(b) - updated(a));
  return (
    <div>
      {newestFirst.map((match) => {
        const presentation = matchPresentation(match);
        return (
          <article className="dispatch-row dispatch-result" key={match.id}>
            <div>
              <h4>{presentation.title}</h4>
              <small>{match.label}</small>
            </div>
            <strong>
              {presentation.result ?? recordedScoreText(match) ?? presentation.status}
            </strong>
            <Button size="small" onClick={() => onMatch(match.id)}>
              View result
            </Button>
          </article>
        );
      })}
    </div>
  );
}

function DispatchAvailability({
  data,
  desk,
  dispatch,
  callDesk,
  activeMatches,
}: Pick<DispatchDeskProps, 'data' | 'dispatch' | 'callDesk'> & {
  desk: Desk;
  activeMatches: Overview['matches'];
}) {
  const { busy, run } = dispatch;
  return (
    <Disclosure title="Player availability and pool holds" className="card">
      <p>
        Snooze lasts until a TO marks the player available. Their matches stay in the draw; other
        pairings continue.
      </p>
      <div className="dispatch-availability">
        {desk.entrants.map((entrant) => {
          const matches = activeMatches.filter(
            (match) => match.player1Id === entrant.id || match.player2Id === entrant.id,
          );
          const availabilityDisabled =
            busy || matches.length > 0 || entrant.availability === 'withdrawn';
          return (
            <div className="dispatch-row" key={entrant.id}>
              <strong>{entrant.name}</strong> · {entrant.availability}
              <div className="ops-match-actions">
                <Button
                  size="small"
                  disabled={availabilityDisabled}
                  onClick={() =>
                    void run({
                      kind: 'availability',
                      playerId: entrant.id,
                      expectedRevision: entrant.revision,
                      availability: entrant.availability === 'snoozed' ? 'available' : 'snoozed',
                      reason:
                        entrant.availability === 'snoozed'
                          ? 'TO marked entrant returned'
                          : 'TO marked entrant away',
                    })
                  }
                >
                  {entrant.availability === 'snoozed'
                    ? `Return ${entrant.name}`
                    : `Snooze ${entrant.name}`}
                </Button>
                {entrant.members.length > 1 &&
                  entrant.members.map((member) => {
                    const name =
                      data.members?.find((m) => m.playerId === member.id)?.name ?? 'Team member';
                    return (
                      <Button
                        key={member.id}
                        size="small"
                        disabled={availabilityDisabled}
                        onClick={() =>
                          void run({
                            kind: 'availability',
                            playerId: member.id,
                            expectedRevision: entrant.revision,
                            availability:
                              member.availability === 'snoozed' ? 'available' : 'snoozed',
                            reason:
                              member.availability === 'snoozed'
                                ? 'TO marked member returned'
                                : 'TO marked member away',
                          })
                        }
                      >
                        {member.availability === 'snoozed' ? 'Return' : 'Snooze'} {name}
                      </Button>
                    );
                  })}
              </div>
              {matches.length > 0 && (
                <AvailabilityBlocker matches={matches} callDesk={callDesk} busy={busy} />
              )}
            </div>
          );
        })}
      </div>
      {desk.pools.map((pool) => (
        <div className="dispatch-row" key={pool.id}>
          <span>
            {pool.division} Pool {String.fromCharCode(65 + pool.index)} ·{' '}
            {pool.active ? 'Open' : 'On hold'}
          </span>
          <Button
            size="small"
            disabled={busy}
            onClick={() =>
              void run({
                kind: 'poolResources',
                poolId: pool.id,
                active: !pool.active,
                stationIds: [],
                selfRun: pool.selfRun,
                autoAcceptScores: pool.autoAcceptScores,
                expectedResourceRevision: desk.resourceRevision,
              })
            }
          >
            {pool.active ? 'Hold pool' : 'Resume pool'}
          </Button>
        </div>
      ))}
    </Disclosure>
  );
}

export function LadderWaits({ data }: { data: Overview }) {
  const qualification = 'qualification' in data ? (data.qualification ?? []) : [];
  return qualification
    .filter((field) => field.waitReason)
    .map((field) => (
      <p role="status" className="dispatch-wait" key={`${field.division}:${field.poolIndex}`}>
        {qualification.length > 1 && `${field.division === 'upper' ? 'Upper' : 'Lower'} · `}
        {field.waitReason?.replace(
          ': waiting for station capacity.',
          ' waits for space after queued sets',
        )}
      </p>
    ));
}

export function OrdinaryCapacitySummary({ desk, data }: { desk: Desk; data: Overview }) {
  return (
    <section className="dispatch-summary" aria-label="Shared capacity">
      <h3>Shared setups</h3>
      <strong>
        {desk.active} / {desk.capacity} in use
      </strong>
      <strong className="dispatch-free">{Math.max(0, desk.capacity - desk.active)} free</strong>

      {desk.stations
        .filter((station) => station.reserved)
        .map((station) => (
          <span key={station.id}>
            {station.name} ·{' '}
            {!station.enabled ? 'Unavailable' : station.currentMatchId ? 'In use' : 'Free'}
          </span>
        ))}
      <LadderWaits data={data} />
      {desk.overCapacity > 0 && (
        <p role="status" className="banner banner-warning">
          {desk.overCapacity} above the new cap. Existing matches stay in place; new ordinary calls
          wait until space is free.
        </p>
      )}
    </section>
  );
}

function PairingFilters({
  search,
  searchInput,
  view,
  onSearchChange,
  onViewChange,
}: {
  search: string;
  searchInput: Ref<HTMLInputElement>;
  view: string;
  onSearchChange: (value: string) => void;
  onViewChange: (value: string) => void;
}) {
  return (
    <div className="dispatch-call-controls dispatch-filters">
      <label>
        Find a pairing
        <Input
          ref={searchInput}
          aria-keyshortcuts={dispatchShortcut('findPairing')}
          value={search}
          onChange={(event) => onSearchChange(event.target.value)}
        />
      </label>
      {view && (
        <label>
          Queue view
          <Select value={view} onValueChange={onViewChange}>
            <SelectItem value="ready">Ready to call</SelectItem>
            <SelectItem value="waiting">Waiting</SelectItem>
            <SelectItem value="all">All queue pairings</SelectItem>
          </Select>
        </label>
      )}
    </div>
  );
}

function AvailabilityBlocker({
  matches,
  callDesk,
  busy,
}: {
  matches: Overview['matches'];
  callDesk: UntakenCallDesk;
  busy: boolean;
}) {
  if (matches.some((match) => match.started)) {
    return (
      <p className="muted">
        Finish the started match or release its setup before changing availability.
      </p>
    );
  }
  return (
    <>
      <p className="muted">
        Return the untaken {matches.length === 1 ? 'call' : 'calls'} before changing availability.
      </p>
      <UntakenCallRecovery
        matchIds={matches.map(({ id }) => id)}
        desk={callDesk}
        showInstructions={false}
        disabled={busy}
      />
    </>
  );
}

function queueEmptyMessage(view: string, filtered: number, queued: number, held: number) {
  let emptyMessage = 'No pairings in the queue.';
  if (filtered) {
    emptyMessage = 'No pairings match this search. Clear the search to see this view.';
  } else if (queued) {
    emptyMessage =
      view === 'ready'
        ? 'No pairings ready to call. Choose Waiting to see what is blocking them.'
        : 'No pairings waiting. Choose Ready to call to see available pairings.';
  } else if (held) {
    emptyMessage = 'No pairings in the queue. Check Held matches and unresolved opponents.';
  }
  return emptyMessage;
}
