import { LadderControls } from './LadderControls';
import { Button } from '../../components/ui/Button';
import { Notice } from '../../components/ui/Feedback';
import { trpc } from '../../lib/trpc';
import { AutomaticCrowdPicks } from './AutomaticCrowdPicks';
import { DispatchSetup } from './DispatchSetup';
import { OrdinaryCapacitySummary } from './DispatchDesk';
import { StationPoolControls } from './StationPoolControls';
import type { Overview } from './dispatchTypes';
import type { DispatchCommandController } from './dispatchCommand';

export function EventSetup({
  data,
  dispatch,
  liveDisabled,
  interrupted,
  act,
  onPool,
}: {
  data: Overview;
  dispatch: DispatchCommandController;
  liveDisabled: boolean;
  interrupted: boolean;
  act: (work: () => Promise<unknown>, message?: string) => Promise<void>;
  onPool: (key: string) => void;
}) {
  const planId = data.plan.id;
  const desk = data.plan.bracketMode === 'native' ? data.operatorDispatch : null;
  return (
    <>
      {desk && dispatch.error && <Notice tone="danger">{dispatch.error}</Notice>}
      {desk && (
        <LadderControls
          desk={desk}
          run={dispatch.run}
          disabled={dispatch.busy || liveDisabled || interrupted}
        />
      )}
      {!data.sharedDispatch && (
        <section className="card ops-setup">
          <h3>Match queue</h3>
          <Button
            type="submit"
            disabled={liveDisabled || !data.plan.softLockedAt}
            onClick={() =>
              void act(() => trpc.eventOps.prepare.mutate({ planId }), 'Match queue refreshed')
            }
          >
            Prepare / refresh matches
          </Button>
        </section>
      )}
      {desk && desk.mode === 'shared' && (
        <div className="dispatch-head">
          <OrdinaryCapacitySummary desk={desk} data={data} />
        </div>
      )}
      {!data.sharedDispatch && (
        <StationPoolControls data={data} disabled={liveDisabled} act={act} onPool={onPool} />
      )}
      {desk && <DispatchSetup desk={desk} run={dispatch.run} disabled={dispatch.busy} />}

      {'crowdPicksAutomatic' in data && data.crowdPicksAutomatic && (
        <AutomaticCrowdPicks
          key={data.plan.id}
          planId={data.plan.id}
          enabled={data.crowdPicksAutomatic.enabled}
          disabled={liveDisabled || interrupted}
          act={act}
        />
      )}
    </>
  );
}
