import { Button } from '../../components/ui/Button';
import { Disclosure } from '../../components/ui/Disclosure';
import { useConfirmation } from '../../lib/confirmation';
import type { Desk, Overview, Run } from './dispatchTypes';

export function LadderControls({
  desk,
  disabled,
  run,
}: {
  desk: Desk;
  disabled: boolean;
  run: Run;
}) {
  const confirm = useConfirmation();
  return desk.pools.map((pool) => {
    const schedule = pool.ladder;
    if (!schedule) return null;
    const { rounds, pairings, byes, reason, stationIds } = schedule;
    const title =
      desk.pools.length > 1 ? `${pool.division === 'upper' ? 'Upper' : 'Lower'} ladder` : 'Ladder';
    const update = async (count: number) => {
      const description =
        count < rounds
          ? `Remove round ${rounds} from the ${title.toLowerCase()}? This removes ${pairings} unplayed matches and ${byes} byes. Earlier rounds stay in place.`
          : `Add round ${count} to the ${title.toLowerCase()}? If qualifying is complete, the next pairings will be drawn immediately.`;
      if (await confirm(description))
        await run({
          kind: 'poolResources',
          poolId: pool.id,
          expectedResourceRevision: desk.resourceRevision,
          active: pool.active,
          stationIds,
          selfRun: pool.selfRun,
          autoAcceptScores: pool.autoAcceptScores,
          ladderRounds: count,
        });
    };
    return (
      <section className="card ops-setup" key={pool.id}>
        <h3>
          {title} rounds · {rounds}
        </h3>
        <div className="ui-actions">
          <Button disabled={disabled || rounds >= 12} onClick={() => void update(rounds + 1)}>
            Add round
          </Button>
          <Button disabled={disabled || Boolean(reason)} onClick={() => void update(rounds - 1)}>
            Remove last round
          </Button>
        </div>
        {reason && <p className="muted">{reason}</p>}
      </section>
    );
  });
}

export function LadderRatings({ data }: { data: Overview }) {
  const fields = 'qualification' in data ? (data.qualification ?? []) : [];
  const names = new Map(data.entrants.map((e) => [e.id, e.name]));
  return fields.map((field) => {
    if (!field.ladderRatings) return null;
    const { through, ratings } = field.ladderRatings;
    const prefix = fields.length > 1 ? (field.division === 'upper' ? 'Upper · ' : 'Lower · ') : '';
    return (
      <Disclosure
        key={field.division}
        title={`${prefix}Ladder ratings · ${through ? `through round ${through}` : 'starting ratings'}`}
        mountWhenClosed={false}
      >
        <p className="muted">
          These provisional ratings guide pairings. They don’t change club ratings.
        </p>
        <div
          className="ops-ladder-history"
          role="region"
          aria-label="Ladder rating history"
          tabIndex={0}
        >
          <table>
            <thead>
              <tr>
                <th scope="col">Player</th>
                {Array.from({ length: through + 1 }, (_, offset) => (
                  <th key={offset} scope="col">
                    {through === offset ? 'Start' : `R${through - offset}`}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ratings.map(({ playerId, rating, previous }) => (
                <tr key={playerId}>
                  <th scope="row">{names.get(playerId) ?? 'Player'}</th>
                  <td>
                    <strong>{rating}</strong>
                  </td>
                  {previous.map((value, i) => (
                    <td key={i}>{value}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Disclosure>
    );
  });
}
