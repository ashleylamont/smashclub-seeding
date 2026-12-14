import { useState } from 'react';
import { StakeChoices } from './CrowdEventPoints';
import { signedPoints, useMatchStake, type Stake, type EventPicks } from '../lib/useEventPicks';
import type { trpc } from '../lib/trpc';
import { Button } from './ui/Button';

type FeaturedSet = EventPicks['featured'][number];
type Pick = Parameters<typeof trpc.eventOps.crowdPicks.pick.mutate>[0];
function returnText(gross: number, stake: number) {
  return (
    <>
      Get {gross / 10} points if correct <strong>({signedPoints(gross - stake * 10)} net)</strong>
    </>
  );
}

export function LegacyPick({
  current,
  canPick,
  edit,
  balance,
  interrupted,
  pending,
  pendingId,
  reset,
  save,
}: {
  current: FeaturedSet;
  canPick: boolean;
  edit: FeaturedSet['edit'];
  balance: number | undefined;
  interrupted: boolean;
  pending: boolean;
  pendingId?: string;
  reset: () => void;
  save: (entrantId: string, wager: Pick['wager'], revision?: number) => void;
}) {
  const spectator = balance === undefined;
  const showMarket = current.status === 'open' || current.status === 'locked';
  const [stake, setStake] = useMatchStake(current);
  function submit(entrantId: string, grossTenths: number | null) {
    if (!current || !canPick || interrupted || pending) return;
    if (stake && (grossTenths === null || (balance ?? 0) < stake * 10)) return;
    const wager: Pick['wager'] =
      stake && grossTenths !== null
        ? { stake, grossTenths, quoteRevision: current.market.revision }
        : undefined;
    save(entrantId, wager);
  }

  return (
    <>
      {canPick && (
        <>
          {balance !== undefined && (
            <StakeChoices
              stake={stake}
              available={balance}
              disabled={interrupted || pending}
              onChange={(amount) => {
                setStake(amount);
                reset();
              }}
            />
          )}
          <strong>Pick the winner</strong>
          <p className="muted">
            {spectator
              ? 'Your pick is public under a spectator alias.'
              : 'Picks are public. Your balance is private.'}
          </p>
        </>
      )}
      {edit ? (
        <EditablePick
          key={`${current.matchId}:${edit.revision}`}
          current={current}
          edit={edit}
          interrupted={interrupted}
          pending={pending}
          reset={reset}
          save={(entrantId, wager, revision) => save(entrantId, wager, revision)}
        />
      ) : showMarket ? (
        <div className="crowd-picks-market">
          {[current.player1, current.player2].map(({ id, name }, side) => {
            const market = current.market.sides[side]!;
            const gross = stake ? market.returnsTenths[stake] : null;
            const payable = !stake || (gross !== null && (balance ?? 0) >= stake * 10);
            return (
              <div key={id} className="crowd-picks-side">
                {canPick ? (
                  <Button
                    variant="primary"
                    disabled={interrupted || pending || !payable}
                    pending={pending && pendingId === id}
                    onClick={() => submit(id, gross)}
                  >
                    {name}
                  </Button>
                ) : (
                  <strong>{name}</strong>
                )}
                {canPick && stake > 0 && (
                  <p>{gross === null ? 'Switch to free to pick' : returnText(gross, stake)}</p>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p>
          {current.player1.name} vs {current.player2.name}
        </p>
      )}
      {canPick && stake > 0 && (
        <p className="muted">
          Totals include the points you use. A miss costs {stake === 1 ? '1 point' : '3 points'}.
        </p>
      )}
      {!edit && <WagerLine wager={showMarket ? current.ownWager : null} />}
    </>
  );
}
function EditablePick({
  current,
  edit,
  interrupted,
  pending,
  save,
  reset,
}: {
  current: FeaturedSet;
  edit: NonNullable<FeaturedSet['edit']>;
  interrupted: boolean;
  pending: boolean;
  save: (entrantId: string, wager: Pick['wager'], revision: number) => void;
  reset: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [entrantId, setEntrantId] = useState(current.ownPick!);
  const originalStake = current.ownWager?.stake ?? 0;
  const [stake, setStake] = useState<Stake>(originalStake);
  const spendable = edit.availableTenths;
  function cancel() {
    setEditing(false);
    setEntrantId(current.ownPick!);
    setStake(originalStake);
    reset();
  }
  if (!editing)
    return (
      <>
        <p>
          {current.player1.name} vs {current.player2.name}
        </p>
        <WagerLine wager={current.ownWager} />
        <div className="ui-actions">
          <Button
            disabled={interrupted || pending}
            onClick={() => {
              reset();
              setEditing(true);
            }}
          >
            Change pick
          </Button>
        </div>
      </>
    );
  const changed = entrantId !== current.ownPick || stake !== originalStake;
  const selectedQuote = stake
    ? edit.quote.sides[entrantId === current.player1.id ? 0 : 1].returnsTenths[stake]
    : null;
  const wager =
    stake && selectedQuote !== null
      ? { stake, grossTenths: selectedQuote, quoteRevision: edit.quote.revision }
      : undefined;
  return (
    <>
      <strong>Change your pick</strong>
      <div className="crowd-picks-market">
        {[current.player1, current.player2].map(({ id, name }) => (
          <div key={id} className="crowd-picks-side">
            <Button
              aria-pressed={entrantId === id}
              variant={entrantId === id ? 'primary' : 'default'}
              disabled={interrupted || pending}
              onClick={() => setEntrantId(id)}
            >
              {name}
            </Button>
          </div>
        ))}
      </div>
      {spendable != null && (
        <>
          <StakeChoices
            stake={stake}
            available={spendable}
            disabled={interrupted || pending}
            onChange={setStake}
          />
          {changed && (
            <p>
              {stake ? (
                selectedQuote === null ? (
                  'No points available. Choose Free or change your pick.'
                ) : (
                  <>{returnText(selectedQuote, stake)}.</>
                )
              ) : (
                'Free pick.'
              )}{' '}
              {(!stake || selectedQuote !== null) &&
                spendable >= stake * 10 &&
                `${(spendable - stake * 10) / 10} points available after saving.`}
            </p>
          )}
        </>
      )}
      <div className="ui-actions">
        <Button
          variant="primary"
          pending={pending}
          disabled={
            interrupted ||
            !changed ||
            (stake > 0 && (selectedQuote === null || (spendable ?? 0) < stake * 10))
          }
          onClick={() => save(entrantId, wager, edit.revision)}
        >
          Save changes
        </Button>
        <Button disabled={pending} onClick={cancel}>
          Cancel
        </Button>
      </div>
    </>
  );
}

function WagerLine({ wager }: { wager: FeaturedSet['ownWager'] }) {
  return wager ? (
    <p>
      {wager.stake} {wager.stake === 1 ? 'point' : 'points'} used · {wager.grossTenths / 10} points
      if correct
    </p>
  ) : null;
}
