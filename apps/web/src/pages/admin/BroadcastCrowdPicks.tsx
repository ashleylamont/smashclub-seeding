import { useId, useState } from 'react';
import { Button } from '../../components/ui/Button';
import { ConfirmCancel, ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { trpc } from '../../lib/trpc';
import type { Overview } from './dispatchTypes';
import './BroadcastCrowdPicks.css';

const statusCopy = {
  open: 'Picks open · Start the set before the first game.',
  paused: 'Picks paused while the set is unavailable.',
  locked: 'Picks closed · Waiting for the result.',
  settled: 'Picks settled from the recorded result.',
  void: 'Picks withdrawn or voided.',
};

export function BroadcastCrowdPicks({
  data,
  station,
  candidate,
  resourceRevision,
  disabled,
  act,
  requestId,
}: {
  data: Overview;
  station?: { id: string; name: string };
  candidate?: Overview['matches'][number];
  resourceRevision?: number;
  disabled: boolean;
  act: (work: () => Promise<unknown>, message?: string) => Promise<void>;
  requestId: (intent: object) => string;
}) {
  const heading = useId();
  const [withdrawMatch, setWithdrawMatch] = useState<string>();
  const desk = 'crowdPicksDesk' in data ? data.crowdPicksDesk : null;
  if (!desk) return null;
  const { latest, eligible } = desk;
  const choices = eligible.filter((row) => station && row.stationIds.includes(station.id));
  const feature =
    station &&
    candidate &&
    resourceRevision !== undefined &&
    choices.some((row) => row.matchId === candidate.id)
      ? {
          planId: data.plan.id,
          matchId: candidate.id,
          stationId: station.id,
          expectedMatchRevision: candidate.revision,
          expectedResourceRevision: resourceRevision,
        }
      : null;
  const match = latest && data.matches.find((row) => row.id === latest.matchId);
  const name = (id: string) => {
    if (id === match?.player1Id) return match.player1Name;
    if (id === match?.player2Id) return match.player2Name;
    return data.entrants.find((entrant) => entrant.id === id)?.name ?? 'Player';
  };
  const confirmMatch =
    latest?.canWithdraw && withdrawMatch === latest.matchId ? latest.matchId : null;
  const stationName = latest && data.stations.find((row) => row.id === latest.stationId)?.name;
  return (
    <section className="card broadcast-crowd-picks" aria-labelledby={heading}>
      <h4 id={heading}>Crowd Picks</h4>
      {latest ? (
        <>
          <p>
            {name(latest.player1Id)} vs {name(latest.player2Id)}
            {stationName && ` · ${stationName}`}
          </p>
          <p role="status">{statusCopy[latest.status]}</p>
        </>
      ) : (
        <p>
          {feature
            ? 'Open picks before starting this set.'
            : choices.length
              ? 'Choose a ready pairing to open picks.'
              : 'No eligible set at this station.'}
        </p>
      )}
      {feature && (
        <div>
          <Button
            disabled={disabled}
            onClick={() =>
              void act(
                () =>
                  trpc.eventOps.crowdPicks.feature.mutate({
                    ...feature,
                    requestId: requestId({ kind: 'feature', ...feature }),
                  }),
                'Crowd Picks opened',
              )
            }
          >
            Open Crowd Picks
          </Button>
        </div>
      )}
      {latest?.canWithdraw && (
        <div>
          <Button disabled={disabled} onClick={() => setWithdrawMatch(latest.matchId)}>
            Withdraw picks
          </Button>
        </div>
      )}
      {confirmMatch && (
        <ConfirmDialog
          title="Withdraw Crowd Picks?"
          description="This closes picks for the set and returns any reserved points."
          open
          onOpenChange={(open) => {
            if (!open) setWithdrawMatch(undefined);
          }}
        >
          <div className="ui-actions">
            <ConfirmCancel />
            <Button
              variant="danger"
              disabled={disabled}
              onClick={() => {
                setWithdrawMatch(undefined);
                const intent = { planId: data.plan.id, matchId: confirmMatch };
                void act(
                  () =>
                    trpc.eventOps.crowdPicks.withdraw.mutate({
                      ...intent,
                      requestId: requestId({ kind: 'withdraw', ...intent }),
                    }),
                  'Crowd Picks withdrawn',
                );
              }}
            >
              Withdraw picks
            </Button>
          </div>
        </ConfirmDialog>
      )}
    </section>
  );
}
