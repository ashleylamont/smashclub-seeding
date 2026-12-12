import { Select, SelectItem } from '../../components/ui/Select';
import type { poolStandings } from '../../lib/eventQueue';
import { poolTitle } from '../../lib/poolFlow';
import { Button } from '../../components/ui/Button';
import type { trpc } from '../../lib/trpc';

type Match = Awaited<ReturnType<typeof trpc.eventOps.overview.query>>['matches'][number];

export function OpsMatchSummary({
  matches,
  callable,
  filter,
  onSelect,
}: {
  matches: Match[];
  callable: Set<string>;
  filter: string;
  onSelect: (status: string) => void;
}) {
  return (
    <div className="ops-stats">
      {(['playing', 'ready', 'waiting', 'complete'] as const).map((status) => (
        <Button
          type="submit"
          variant={filter === status ? 'primary' : 'default'}
          key={status}
          className="ui-count-filter"
          aria-pressed={filter === status}
          onClick={() => onSelect(status)}
        >
          <strong>
            {status === 'ready'
              ? callable.size
              : status === 'waiting'
                ? matches.filter(
                    (match) =>
                      match.status === 'blocked' ||
                      (match.status === 'ready' && !callable.has(match.id)),
                  ).length
                : matches.filter((match) => match.status === status).length}
          </strong>
          <span>
            {status === 'playing'
              ? 'Playing now'
              : status === 'ready'
                ? 'Ready to start'
                : status === 'waiting'
                  ? 'Waiting'
                  : 'Finished'}
          </span>
        </Button>
      ))}
    </div>
  );
}

export function MatchGroupFilter({
  plan,
  pools,
  value,
  onChange,
}: {
  plan: Awaited<ReturnType<typeof trpc.eventOps.overview.query>>['plan'];
  pools: ReturnType<typeof poolStandings>;
  value: string;
  onChange: (value: string) => void;
}) {
  const ladder = plan.structureOptions?.pipeline?.qualification.kind === 'ladder';
  return (
    <label>
      {ladder ? 'Stage' : 'Pool'}
      <Select value={value} onValueChange={onChange}>
        <SelectItem value="all">
          {ladder ? 'Ladder and brackets' : 'All pools and brackets'}
        </SelectItem>
        {pools.map((pool) => {
          const key = `${pool.division}:${pool.poolIndex}`;
          return (
            <SelectItem key={key} value={key}>
              {ladder
                ? pools.length === 1
                  ? 'Ladder'
                  : `${pool.division === 'upper' ? 'Upper' : 'Lower'} ladder`
                : poolTitle(key, plan.structure, 'caption')}
            </SelectItem>
          );
        })}
      </Select>
    </label>
  );
}
