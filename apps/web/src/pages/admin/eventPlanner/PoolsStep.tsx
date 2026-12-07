import { isSplitStructure, finalsRoles, isKnockout } from '@smashclub/shared';
import { winnersCount } from '@smashclub/tournament-formats';
import { Select, SelectItem } from '../../../components/ui/Select';
import { Button } from '../../../components/ui/Button';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { trpc } from '../../../lib/trpc';
import type { EventPlanDivision, EventPlanPool, EventPlanView } from '../../../lib/apiTypes';
import { DIVISION_LABEL } from './labels';

/**
 * Step 5 and step 7: the pool cards, and the worksheet that records how each
 * pool actually finished.
 *
 * New native draws decide distinct set-win orders at the official result boundary.
 * This worksheet remains the explicit ruling path for ties and legacy/remote draws.
 */

export function PoolsStep({ view, onChanged }: { view: EventPlanView; onChanged: () => void }) {
  const { plan } = view;
  if (isKnockout(plan.structure)) {
    if (plan.status === 'roster_frozen')
      return (
        <section className="card section">
          <h3>Knockout draw</h3>
          <p>Generate the seeded knockout draw in Divisions.</p>
        </section>
      );

    const closed = plan.status === 'complete' || plan.status === 'cancelled';
    const readyToLock = !closed && !plan.softLockedAt;
    return (
      <section className="card section">
        <h3>{readyToLock ? 'Knockout draw ready' : 'Knockout draw'}</h3>
        <p>
          {closed
            ? 'Review the draw in the event desk.'
            : readyToLock
              ? 'Open the event desk to lock the seeded draw and start matches.'
              : 'Review the draw and manage matches in the event desk.'}
          {!closed && ' Automatic byes use no played games.'}
        </p>
        <Button asChild variant="primary">
          <a href={`/admin/event-operations?plan=${plan.id}`}>Open event desk</a>
        </Button>
      </section>
    );
  }

  const linked = plan.bracketMode === 'challonge';
  const hasConsolation =
    linked || finalsRoles(plan.structure, plan.structureOptions).includes('consolation');
  const playoffSize = plan.structureOptions?.playoffSize;

  return (
    <div>
      <div className="page-header">
        <h3>Pools</h3>
        <span className="muted">
          {plan.structure === 'pipeline'
            ? 'Qualification standings feed the brackets configured in Tournament format. Swiss and ladder rounds are paired after the preceding round finishes.'
            : plan.structure === 'round_robin'
              ? 'Every entrant plays every other entrant. Confirm the finishing order after resolving ties, then finalize the event.'
              : plan.structure === 'round_robin_finals'
                ? `Every entrant plays every other entrant. Confirm the finishing order, then advance ${playoffSize ? `the top ${playoffSize} active entrants` : 'all active entrants'} to playoffs.`
                : `Balanced pools of three to five ${plan.competitionFormat === 'doubles' ? 'teams' : 'players'}, striped across seed order. The top half of the active field in each pool, rounded up, advances to championship, and at least two advance when available.`}
          {hasConsolation &&
            plan.structure !== 'pipeline' &&
            (plan.structure !== 'round_robin_finals' || playoffSize) &&
            ' Remaining active entrants are eligible for consolation.'}
        </span>
      </div>
      {view.divisions.map((division) => (
        <DivisionPools
          key={division.division}
          plan={plan}
          division={division}
          hasConsolation={hasConsolation}
          consolationAttached={view.brackets.some(
            (bracket) =>
              bracket.division === division.division &&
              bracket.stage === 'consolation' &&
              bracket.challongeSlug !== null,
          )}
          onChanged={onChanged}
        />
      ))}
    </div>
  );
}

function DivisionPools({
  plan,
  division,
  hasConsolation,
  consolationAttached,
  onChanged,
}: {
  plan: EventPlanView['plan'];
  division: EventPlanDivision;
  hasConsolation: boolean;
  consolationAttached: boolean;
  onChanged: () => void;
}) {
  const { id: planId, status, bracketMode, structure } = plan;
  const open = Boolean(structure && !isSplitStructure(structure, plan.structureOptions?.pipeline));
  if (division.pools.length === 0) {
    return (
      <div className="card section">
        <h4>{open ? 'Open' : DIVISION_LABEL[division.division]}</h4>
        <p className="muted">No pools yet — freeze the roster and generate pools first.</p>
      </div>
    );
  }

  const confirmedPools = division.pools.filter((pool) =>
    pool.members.every((member) => member.place !== null),
  ).length;
  const canResolveTies =
    !division.fixedLegacyFinals || division.pools.some((pool) => !pool.orderLockedReason);
  const lockReason =
    status === 'complete' || status === 'cancelled'
      ? 'Placements are read-only while this event is closed.'
      : status === 'roster_frozen' || status === 'draft'
        ? 'Generate pools before confirming finishing orders.'
        : consolationAttached
          ? 'Reconcile and detach the linked consolation bracket before changing pool placements.'
          : null;
  const linked = bracketMode === 'challonge';
  const nativeWithdrawalGuidance =
    structure === 'round_robin'
      ? ''
      : 'Before the finals field is set, only active entrants are eligible to advance.';
  return (
    <div className="card section">
      <div className="page-header">
        <h4>
          {open ? 'Open' : DIVISION_LABEL[division.division]}{' '}
          <span className="muted">
            {division.poolCount === 1 ? '1 pool' : `${division.poolCount} pools`} · sizes{' '}
            {division.pools.map((pool) => pool.members.length).join(' / ')}
          </span>
        </h4>
      </div>
      <p className="muted">
        {confirmedPools}/{division.poolCount} pools confirmed.
        {canResolveTies && !lockReason && ' Resolve ties using the event rules before confirming.'}
      </p>
      {division.fixedLegacyFinals ? (
        <p className="muted">
          See the fixed finals draw in the{' '}
          <a href={`/admin/event-operations?plan=${planId}`}>event desk</a>.
        </p>
      ) : division.pools.some((pool) => pool.qualifierRoster) ? (
        <p className="muted">
          The finals field is fixed. Later withdrawals use availability or forfeits. Returning
          entrants outside the field do not add finals places.
        </p>
      ) : null}
      {lockReason && (
        <p className="muted">
          {division.fixedLegacyFinals ? 'This worksheet is read-only.' : lockReason}
        </p>
      )}
      {division.championship.length > 0 && (
        <div className="consolation-preview">
          <h5>
            {structure === 'round_robin_finals' ? 'Playoff qualifiers' : 'Championship qualifiers'}
          </h5>
          <ul>
            {division.championship.map((entrant) => (
              <li key={entrant.playerId}>
                <span className="chip">{entrant.label}</span> {entrant.name}
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="pool-grid">
        {division.pools.map((pool) => (
          <PoolCard
            key={pool.poolIndex}
            planId={planId}
            divisionKey={division.division}
            pool={pool}
            locked={lockReason !== null}
            withdrawalGuidance={linked ? linkedWithdrawalGuidance(pool) : nativeWithdrawalGuidance}
            fixedLegacyFinals={division.fixedLegacyFinals === true}
            onChanged={onChanged}
          />
        ))}
      </div>

      {hasConsolation &&
        !division.fixedLegacyFinals &&
        (division.consolation ? (
          <div className="consolation-preview">
            <h5>Consolation draw</h5>
            <ol className="consolation-list">
              {division.consolation.roundOne.map((pair, index) => (
                <li key={index}>
                  <span className="chip">{pair.a.label}</span> {nameOf(division, pair.a.playerId)}
                  {pair.b ? (
                    <>
                      {' v '}
                      <span className="chip">{pair.b.label}</span>{' '}
                      {nameOf(division, pair.b.playerId)}
                    </>
                  ) : (
                    <span className="muted"> — bye</span>
                  )}
                </li>
              ))}
            </ol>
            {division.consolation.rematches.length > 0 && (
              <p className="error-text">
                Pool rematch in round one — review the draw before creating consolation.
              </p>
            )}
          </div>
        ) : (
          <p className="muted">
            {division.pools.every((pool) => pool.members.every((member) => member.place !== null))
              ? 'No active entrants are eligible for consolation.'
              : linked
                ? 'Confirm every pool’s finishing order to generate the consolation draw and its import list.'
                : 'Consolation places follow confirmed pool results. Review the draw in the event desk.'}
          </p>
        ))}
    </div>
  );
}

function linkedWithdrawalGuidance(pool: EventPlanPool): string {
  const count = winnersCount(pool.members.filter((member) => !member.withdrawn).length);
  return `This pool sends ${count} to championship. Update linked Challonge brackets to match.`;
}

function nameOf(division: EventPlanDivision, playerId: string): string {
  for (const pool of division.pools) {
    const member = pool.members.find((entry) => entry.playerId === playerId);
    if (member) return member.name;
  }
  return '?';
}

/**
 * One pool: the card you print, and the worksheet you fill in afterwards.
 * Places are chosen with selects rather than drag rows so the whole thing works
 * on a phone at the venue and from a keyboard.
 */
type PoolCardProps = {
  planId: string;
  divisionKey: 'upper' | 'lower';
  pool: EventPlanPool;
  locked: boolean;
  withdrawalGuidance: string;
  fixedLegacyFinals: boolean;
  onChanged: () => void;
};

function PoolCard({ pool, fixedLegacyFinals, ...editor }: PoolCardProps) {
  return (
    <div className="pool-card">
      <h5>Pool {pool.label}</h5>
      <ol className="pool-members">
        {pool.members.map((member) => (
          <li key={member.playerId}>
            <span className="seed-number">{member.seed}</span> {member.name}
            {member.withdrawn && <span className="chip">Withdrawn</span>}
            {member.place !== null && <span className="chip">{ordinal(member.place)}</span>}
          </li>
        ))}
      </ol>

      <div className="pool-worksheet">
        <span className="form-label">Final order</span>
        {pool.orderStatus && <p className="muted">{pool.orderStatus.reason}</p>}
        {pool.orderLockedReason && <p className="muted">{pool.orderLockedReason}</p>}
        {(!fixedLegacyFinals || !pool.orderLockedReason) && (
          <PoolOrderEditor pool={pool} fixedLegacyFinals={fixedLegacyFinals} {...editor} />
        )}
      </div>
    </div>
  );
}

function PoolOrderEditor({
  planId,
  divisionKey,
  pool,
  locked,
  withdrawalGuidance,
  fixedLegacyFinals,
  onChanged,
}: PoolCardProps) {
  const saved = pool.members.every((member) => member.place !== null)
    ? [...pool.members].sort((a, b) => a.place! - b.place!).map((member) => member.playerId)
    : pool.members.map((_, place) => {
        const options = pool.rulingOptions?.[place];
        return options?.length === 1 ? options[0]! : '';
      });
  const evidence = JSON.stringify([
    pool.placementRevision,
    pool.matchRevisionToken,
    pool.members.map((member) => member.playerId),
    saved,
  ]);
  const [order, setOrder] = useState(saved);
  const [lastEvidence, setLastEvidence] = useState(evidence);
  if (evidence !== lastEvidence) {
    setLastEvidence(evidence);
    setOrder(saved);
  }

  const save = useMutation({
    mutationFn: () =>
      trpc.admin.eventPlanner.savePoolPlacements.mutate({
        planId,
        division: divisionKey,
        pools: [
          {
            poolIndex: pool.poolIndex,
            playerIdsInOrder: order,
            ...(pool.matchRevisionToken
              ? { expectedMatchRevisionToken: pool.matchRevisionToken }
              : { expectedMatchRevisions: pool.matchRevisions ?? [] }),
            expectedPlacementRevision: pool.placementRevision,
          },
        ],
      }),
    onSuccess: onChanged,
  });

  const readOnly =
    locked ||
    save.isPending ||
    Boolean(pool.orderLockedReason) ||
    pool.orderStatus?.status === 'review_pending';
  const chosen = order.filter((id) => id !== '');
  const complete = chosen.length === pool.members.length && new Set(chosen).size === chosen.length;

  return (
    <>
      {!locked && !fixedLegacyFinals && pool.members.some((member) => member.withdrawn) && (
        <p className="muted">
          Include withdrawn entrants in the recorded finishing order.{' '}
          {!pool.qualifierRoster && withdrawalGuidance}
        </p>
      )}
      {pool.members.map((_, place) => {
        const options = pool.rulingOptions?.[place];
        const members = options
          ? pool.members.filter((member) => options.includes(member.playerId))
          : pool.members;
        return (
          <div key={place} className="pool-place">
            <span>{ordinal(place + 1)}</span>
            {options?.length === 1 ? (
              <span className="pool-place-name">{members[0]?.name}</span>
            ) : (
              <Select
                disabled={readOnly}
                value={order[place] ?? ''}
                aria-label={`${ordinal(place + 1)} place in pool ${pool.label}`}
                onValueChange={(selectedValue) => {
                  const next = [...order];
                  next[place] = selectedValue;
                  setOrder(next);
                }}
              >
                <SelectItem value="">—</SelectItem>
                {members.map((member) => (
                  <SelectItem key={member.playerId} value={member.playerId}>
                    {member.name}
                  </SelectItem>
                ))}
              </Select>
            )}
          </div>
        );
      })}
      <Button
        variant="primary"
        size="small"
        type="button"
        disabled={readOnly || !complete}
        onClick={() => save.mutate()}
        title={
          complete ? 'Save this pool’s finishing order' : 'Every entrant needs exactly one place'
        }
      >
        {save.isPending
          ? 'Saving…'
          : pool.orderStatus?.status === 'automatic' || pool.orderStatus?.status === 'partial'
            ? 'Record organiser ruling'
            : 'Confirm pool'}
      </Button>
      {save.isError && <p className="error-text">{save.error.message}</p>}
    </>
  );
}

function ordinal(place: number): string {
  return ['1st', '2nd', '3rd', '4th'][place - 1] ?? `${place}th`;
}
