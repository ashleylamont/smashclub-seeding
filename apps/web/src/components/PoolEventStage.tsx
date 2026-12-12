import { SmashmasTerm } from './SmashmasExtras';
import { matchStation } from '../lib/playerMatchView';
import { StepNavigation } from './ui/StepNavigation';
import { recordedPerspective } from '../lib/ladderProgress';
import { matchNeedsReview } from '../lib/attendeeMatches';
import { useId } from 'react';
import { Disclosure } from './ui/Disclosure';
import { Progress } from './ui/Progress';
import { PoolRoundSchedule, PoolStationQueue } from './PoolStationQueue';
import { matchesPool } from '../lib/poolFlow';
import type { PlayerEventHub, PublicEventSnapshot } from '../lib/usePlayerEventHub';

export function EventProgress({
  data,
  selectedPool,
}: {
  data: PublicEventSnapshot;
  selectedPool: string;
}) {
  const noteId = useId();
  const matches = data.matches.filter((match) => matchesPool(match, selectedPool));
  const complete = matches.filter((match) => match.status === 'complete').length;
  const finals = eventFinalsProgress(data);
  const poolProgress = Boolean(selectedPool) || finals === 'pending';
  const title = poolProgress ? 'Pool progress' : 'Event progress';
  const note =
    finals === 'pending'
      ? 'The finals draw is pending.'
      : finals === 'partial'
        ? 'The remaining finals draws are pending.'
        : null;
  return (
    <aside className="ladder-stage-progress" aria-label={title}>
      <span>
        {title} ·{' '}
        <strong className="num">
          {complete} / {matches.length}
        </strong>{' '}
        sets complete
        {note && (
          <span className="player-event-progress-note" id={noteId}>
            {note}
          </span>
        )}
      </span>
      <Progress
        label={poolProgress ? 'Pool sets completed' : 'Sets completed'}
        aria-describedby={note ? noteId : undefined}
        value={complete}
        max={Math.max(1, matches.length)}
      />
    </aside>
  );
}

function eventFinalsProgress(data: PublicEventSnapshot) {
  const { plan, matches, nativeBrackets, brackets, pendingFinals } = data;
  const poolThenFinals =
    plan.structure === 'dual_division' ||
    plan.structure === 'pools_finals' ||
    plan.structure === 'round_robin_finals';
  if (
    !poolThenFinals ||
    plan.bracketMode !== 'native' ||
    !['pools_ready', 'underway'].includes(plan.status) ||
    plan.historicalResultsSlug ||
    brackets.some((bracket) => bracket.slug)
  )
    return;

  // Published brackets can be empty. Finals match records also establish that a draw exists.
  const hasDraw =
    nativeBrackets.length > 0 ||
    matches.some((match) => match.stage === 'main' || match.stage === 'consolation');
  if (hasDraw) return pendingFinals?.length ? 'partial' : undefined;

  const pools = matches.filter((match) => match.stage === 'group');
  if (pools.length && pools.every((match) => match.status === 'complete')) return 'pending';
}

export function PoolSchedule({
  hub,
  data,
  onReport,
}: {
  onReport: (id: string) => void;
  hub: PlayerEventHub;
  data: PublicEventSnapshot;
}) {
  const rounds = (
    <PoolRoundSchedule
      data={data}
      selectedPool={hub.selectedPool}
      playerId={hub.player}
      recordedOnly={hub.closed}
      meetingsPerPairing={
        data.plan.liveOwned ? data.plan.structureOptions?.roundRobinMeetings : undefined
      }
    />
  );
  if (hub.closed && !data.poolRounds?.some(({ rounds }) => rounds.length)) return null;
  if (hub.closed) return <Disclosure title="Pool schedule history">{rounds}</Disclosure>;
  const queues = (
    <PoolStationQueue
      data={data}
      selectedPool={hub.selectedPool}
      stationId={hub.stationId}
      playerId={hub.player}
      onStart={(input) => void hub.start(input)}
      onReport={onReport}
      pendingMatchId={hub.starting}
      disabled={!hub.canWrite}
    />
  );
  const poolMatches = hub.playerMatches.filter((match) => match.stage === 'group');
  const finishedPoolMatches =
    poolMatches.length > 0 && poolMatches.every((match) => match.status === 'complete');
  return (
    <>
      {queues}
      {hub.player && finishedPoolMatches ? (
        <Disclosure title="Your pool schedule history">{rounds}</Disclosure>
      ) : (
        rounds
      )}
    </>
  );
}

// Rounds identify the published pairings. Stations can play them out of order.
export function PoolMatchSteps({
  hub,
  data,
  onSelect,
  children,
}: {
  hub: PlayerEventHub;
  data: PublicEventSnapshot;
  onSelect: (id: string) => void;
  children: React.ReactNode;
}) {
  if (
    !hub.player ||
    hub.closed ||
    hub.journey?.state === 'withdrawn' ||
    (hub.nextMatch && hub.nextMatch.stage !== 'group')
  )
    return children;
  const matches = hub.playerMatches.filter((m) => m.stage === 'group');
  if (!matches.some((m) => m.status !== 'complete')) return children;
  const published = data.poolRounds?.flatMap((pool) => pool.rounds) ?? [];
  const rounds = new Map(published.flatMap((r) => r.matchIds.map((id) => [id, r.round] as const)));
  const pairings = matches.map((match) => ({ match, round: rounds.get(match.id) }));
  const rests = published
    .filter((r) => r.restingPlayerIds.includes(hub.player))
    .map(({ round }) => ({ round, match: undefined }));
  const entries = [...pairings, ...rests].sort(
    (a, b) => (a.round ?? Infinity) - (b.round ?? Infinity),
  );
  const steps = entries.map(({ match, round }) => ({
    label: round ? `R${round}` : 'Pool',
    ...(match ? poolStep(match, hub, data) : { description: 'Rest', detail: '', disabled: true }),
  }));
  return (
    <div className="ladder-personal-history">
      <h3>
        <SmashmasTerm festive="Polar pairings">Pool pairings</SmashmasTerm>
      </h3>
      <StepNavigation
        vertical
        label="Browse pool pairings"
        selected={entries.findIndex(({ match }) => match?.id === hub.selectedMatch)}
        steps={steps}
        onSelect={(index) => {
          const match = entries[index]?.match;
          if (match) onSelect(match.id);
        }}
      />
    </div>
  );
}

function poolStep(
  match: PublicEventSnapshot['matches'][number],
  hub: PlayerEventHub,
  data: PublicEventSnapshot,
) {
  const first = match.player1Id === hub.player || match.player1MemberIds?.includes(hub.player);
  const ownId = first ? match.player1Id : match.player2Id;
  const opponent = first ? match.player2Name : match.player1Name;
  const done = match.status === 'complete';
  const current = match.status === 'playing' && hub.playOpen;
  const detail = matchNeedsReview(hub, match)
    ? 'Pending'
    : done && ownId
      ? (recordedPerspective(match, ownId).result ?? 'Done')
      : current
        ? 'Live'
        : matchStation(data, match).call === 'Play next'
          ? 'Next'
          : 'Waiting';
  return {
    description:
      match.outcome === 'bye'
        ? 'Bye'
        : match.player1Id && match.player2Id && opponent
          ? opponent
          : 'Awaiting opponent',
    detail,
    current,
    done,
  };
}
