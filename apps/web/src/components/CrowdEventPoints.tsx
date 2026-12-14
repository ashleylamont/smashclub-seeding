import { Progress } from './ui/Progress';
import { Link } from '@tanstack/react-router';
import { signedPoints, type EventPicks, type Stake } from '../lib/useEventPicks';
import { Button } from './ui/Button';
import { Disclosure } from './ui/Disclosure';

export function EventPoints({ data }: { data: EventPicks }) {
  const { boosts, points, pointsBoard: board = [] } = data;
  const me = board.find((entry) => entry.own);
  return (
    <>
      {boosts && boosts.available !== null && (
        <div className="crowd-boost-progress">
          <div className="crowd-points-summary">
            <strong>
              {boosts.available} {boosts.available === 1 ? 'boost' : 'boosts'} left
            </strong>
            <span>{3 - boosts.untilNext}/3 standard picks correct</span>
          </div>
          <Progress
            label="Correct standard picks towards a boost"
            max={3}
            value={3 - boosts.untilNext}
          />
          <span>
            Play a set or get {boosts.untilNext} more standard{' '}
            {boosts.untilNext === 1 ? 'pick' : 'picks'} right for a boost.
          </span>
        </div>
      )}
      {data.wallet && (
        <div className="crowd-points-summary">
          <strong>{data.wallet.availableTenths / 10} points available</strong>
          {points && (
            <span>
              {signedPoints(points.netTenths)} net · {points.pendingTenths / 10} in play
            </span>
          )}
        </div>
      )}
      <Disclosure title={me ? `Event points · #${me.rank} of ${board.length}` : 'Event points'}>
        {board.length ? (
          <ol aria-label="Event points standings" className="crowd-points-list">
            {board.map((row) => (
              <li key={row.playerId} aria-current={row.own ? 'true' : undefined}>
                <strong>#{row.rank}</strong>
                <Link to="/players/$playerId" params={{ playerId: row.playerId }}>
                  {row.name}
                  {row.own && boosts && ' (you)'}
                </Link>
                {boosts ? <strong>{row.score} pts</strong> : row.own && <strong>You</strong>}
              </li>
            ))}
          </ol>
        ) : (
          <p>The board opens with the first result for a linked player’s pick.</p>
        )}
        {boosts ? (
          <>
            <p>
              A correct pick scores 1 point. Pick a winner who started at 35% or less in the opening
              forecast to score 2 for an upset. A boost doubles either score.
            </p>
            {boosts.available !== null && (
              <p className="muted">
                You started with {boosts.starter} boosts, earned {boosts.played} from playing and{' '}
                {boosts.earned} from predictions, and used {boosts.used}. Change your pick or remove
                its boost before play starts.
              </p>
            )}
          </>
        ) : (
          <p>Ranked by the change in points from completed picks this event. Ties share a place.</p>
        )}
        {points && (
          <p className="muted">
            You started with 30 points.{' '}
            {points.bonusTenths
              ? 'You earned 3 more for playing.'
              : 'Play a set to earn 3 more, once per event.'}{' '}
            Points in play are reserved until the result.
          </p>
        )}
      </Disclosure>
    </>
  );
}

export function StakeChoices({
  stake,
  available,
  disabled,
  onChange,
}: {
  stake: Stake;
  available: number;
  disabled: boolean;
  onChange: (stake: Stake) => void;
}) {
  return (
    <div className="ui-actions" role="group" aria-label="Play points">
      {([0, 1, 3] as const).map((amount) => (
        <Button
          key={amount}
          aria-pressed={stake === amount}
          variant={stake === amount ? 'primary' : 'default'}
          disabled={disabled || amount * 10 > available}
          onClick={() => onChange(amount)}
        >
          {amount === 0 ? 'Free' : amount === 1 ? '1 point' : '3 points'}
        </Button>
      ))}
    </div>
  );
}
