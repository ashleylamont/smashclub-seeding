import { Disclosure } from '../../components/ui/Disclosure';
import { Button } from '../../components/ui/Button';
import { opsAttention } from '../../lib/opsAttention';
import type { poolStandings } from '../../lib/eventQueue';
import { stationQueueId, poolOrderControlId, type OpsSection } from '../../lib/opsWorkspace';
import { poolTitle } from '../../lib/poolFlow';
import type { trpc } from '../../lib/trpc';
import './OpsAttentionDesk.css';

type Overview = Awaited<ReturnType<typeof trpc.eventOps.overview.query>>;
export function OpsAttentionDesk({
  data,
  pools,
  interrupted,
  onMatch,
  onJump,
}: {
  data: Overview;
  pools: ReturnType<typeof poolStandings>;
  interrupted: boolean;
  onMatch: (matchId: string) => void;
  onJump: (id: string, section?: OpsSection) => void;
}) {
  const { reports, decisions, poolRulings, dispatch, needsStations } = opsAttention(data, pools);
  const stale = reports.filter((report) => report.stale).length;
  const disputes = reports.filter((report) => report.isDispute);
  const firstDispute = disputes.find((report) => !report.stale) ?? disputes[0];
  const count = reports.length + decisions.length + poolRulings.length + (needsStations ? 1 : 0);
  const hasActions = count > 0 || dispatch.length > 0;
  if (
    ['complete', 'cancelled'].includes(data.plan.status) ||
    ((interrupted || data.sharedDispatch) && !hasActions)
  )
    return null;
  return (
    <section
      className={hasActions ? 'card ops-attention' : 'ops-attention'}
      aria-label={count === 0 ? 'Needs attention' : undefined}
      aria-labelledby={count > 0 ? 'ops-attention-title' : undefined}
    >
      {count > 0 && (
        <h3 id="ops-attention-title">
          Needs attention <span className="chip">{count}</span>
        </h3>
      )}
      {!hasActions && !interrupted && (
        <p className="muted ops-attention-status">No decisions pending.</p>
      )}
      {firstDispute && (
        <div className="ui-actions ops-attention-disagreements">
          <p className="muted" role="status">
            {disputes.length} conflicting score {disputes.length === 1 ? 'report' : 'reports'}
          </p>
          <Button size="small" onClick={() => onJump(`score-report-${firstDispute.id}`)}>
            Review disagreements
          </Button>
        </div>
      )}
      <div className="ops-attention-groups">
        {reports.length > 0 && (
          <Disclosure
            title={
              <>
                Score reviews · {reports.length}
                {stale > 0 ? ` (${stale} changed since submission)` : ''}
              </>
            }
            className="ops-attention-group"
          >
            <ul>
              {reports.map((report) => (
                <li key={report.id}>
                  <div>
                    <strong>
                      {report.match?.player1Name ?? 'Player'} {report.score1}–{report.score2}{' '}
                      {report.match?.player2Name ?? 'Player'}
                    </strong>
                    <span>
                      {report.match?.label ?? 'Match unavailable'} ·{' '}
                      {report.stale
                        ? 'Match changed — check the current result before rejecting or correcting.'
                        : report.isDispute
                          ? 'Conflicting submission'
                          : 'Awaiting TO approval'}
                    </span>
                  </div>
                  <Button
                    size="small"
                    type="submit"
                    onClick={() => onJump(`score-report-${report.id}`)}
                  >
                    Review score
                  </Button>
                </li>
              ))}
            </ul>
          </Disclosure>
        )}
        {poolRulings.length > 0 && (
          <Disclosure title={`Pool orders · ${poolRulings.length}`} className="ops-attention-group">
            <ul>
              {poolRulings.map(({ poolId, division, poolIndex }) => {
                const title = poolTitle(`${division}:${poolIndex}`, data.plan.structure, 'heading');
                return (
                  <li key={poolId}>
                    <strong>{title}</strong>
                    <Button
                      size="small"
                      aria-label={`Review pool order for ${title}`}
                      onClick={() => onJump(poolOrderControlId(poolId), 'draw')}
                    >
                      Review pool order
                    </Button>
                  </li>
                );
              })}
            </ul>
          </Disclosure>
        )}
        {decisions.length > 0 && (
          <Disclosure
            title={<> Match decisions · {decisions.length} </>}
            className="ops-attention-group"
          >
            <ul>
              {decisions.map((match) => (
                <li key={match.id}>
                  <div>
                    <strong>
                      {match.player1Name || 'Awaiting player'} vs{' '}
                      {match.player2Name || 'Awaiting player'}
                    </strong>
                    <span>
                      {match.label} · {match.blockedReason ?? 'An organiser has held this match.'}
                    </span>
                  </div>
                  <Button size="small" type="submit" onClick={() => onMatch(match.id)}>
                    Open match
                  </Button>
                </li>
              ))}
            </ul>
          </Disclosure>
        )}
        {needsStations && (
          <div className="ops-attention-setup">
            <p>
              <strong>
                {data.sharedDispatch ? 'No match capacity configured' : 'No stations configured'}
              </strong>
              <br />
              <span className="muted">
                {data.sharedDispatch
                  ? 'Set ordinary match capacity or add an available named station.'
                  : 'Add your setups so players and TOs can see where matches should be played.'}
              </span>
            </p>
            <Button size="small" type="submit" onClick={() => onJump('station-controls')}>
              {data.sharedDispatch ? 'Set up match capacity' : 'Set up stations'}
            </Button>
          </div>
        )}
      </div>
      {dispatch.length > 0 && (
        <Disclosure
          title={
            <>
              Ready to dispatch · {dispatch.length} free{' '}
              {dispatch.length === 1 ? 'station' : 'stations'}
            </>
          }
          className={count > 0 ? 'ops-attention-dispatch' : 'ops-dispatch-only'}
        >
          <p className="muted">
            {data.plan.structureOptions?.pipeline?.qualification.kind === 'ladder'
              ? 'Call the next pairing at each free station. Later rounds use any remaining capacity.'
              : 'These stations have a next pairing. Self-running pools can start it themselves. Use station controls if they need a hand.'}
          </p>
          <ul>
            {dispatch.map(({ station, match }) => (
              <li key={station.id}>
                <div>
                  <strong>{station.name}</strong>
                  <span>
                    {match.player1Name} vs {match.player2Name} · {match.label}
                  </span>
                </div>
                <Button
                  size="small"
                  type="submit"
                  onClick={() =>
                    onJump(data.sharedDispatch ? 'active-pairings' : stationQueueId(station.id))
                  }
                >
                  Station controls
                </Button>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
    </section>
  );
}
