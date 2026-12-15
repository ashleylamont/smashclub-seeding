import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { authClient } from '../lib/auth';
import { CrowdPlayerLink } from '../components/CrowdPlayerLink';
import { InfoTip } from '../components/InfoTip';
import { Button } from '../components/ui/Button';
import { Disclosure } from '../components/ui/Disclosure';
import { EmptyState, LoadingState, Notice } from '../components/ui/Feedback';
import { PageHeader } from '../components/ui/PageHeader';
import { trpc } from '../lib/trpc';
import { hasOpenCrowdPicks, usePublicEventNights } from '../lib/publicEvents';
import './CrowdPicksPage.css';

const standingsKey = ['crowd-standings'];

export function CrowdPicksPage() {
  const { data: session } = authClient.useSession();
  const board = useQuery({
    queryKey: standingsKey,
    queryFn: () => trpc.crowdStandings.leaderboard.query(),
    retry: false,
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
  const standings = board.isSuccess ? board.data : undefined;
  const events = usePublicEventNights(standings?.enabled === true);
  const open = events.data?.filter(hasOpenCrowdPicks) ?? [];
  return (
    <div className="crowd-standings-page">
      <PageHeader title="Crowd Picks" description="Call the winner before play starts." />
      {board.isPending && <LoadingState>Loading standings…</LoadingState>}
      {board.isError && (
        <Notice tone="danger">
          Crowd Picks standings could not be loaded.{' '}
          <Button variant="plain" onClick={() => void board.refetch()}>
            Try again
          </Button>
        </Notice>
      )}
      {standings && !standings.enabled && <EmptyState title="Crowd Picks is unavailable" />}
      {standings?.enabled && (
        <>
          <div className="crowd-standings-layout">
            <div className="crowd-standings-guide">
              <section className="card crowd-picks-open" aria-labelledby="crowd-picks-open-heading">
                <h2 id="crowd-picks-open-heading">Open picks</h2>
                {open.length ? (
                  <div className="ui-actions">
                    {open.map((event) => (
                      <Button asChild key={event.id} variant="primary">
                        <Link to="/play/$planId" params={{ planId: event.id }} hash="crowd-picks">
                          {event.name}
                        </Link>
                      </Button>
                    ))}
                  </div>
                ) : (
                  <p className="muted">
                    {events.isError
                      ? 'Open picks could not be checked.'
                      : events.isPending
                        ? 'Checking for open picks…'
                        : 'No picks open right now.'}
                  </p>
                )}
                <Link to="/play">Find an event</Link>
                {session && (
                  <CrowdPlayerLink key={session.user.id} session={session} rules="club" />
                )}
              </section>
              <Disclosure title="How to play">
                <p>
                  Sign in and choose a winner. Your pick is public under your player name or
                  spectator alias. You can change it until play starts.
                </p>
                <dl className="crowd-standings-rules">
                  <div>
                    <dt>Correct pick</dt>
                    <dd>+1</dd>
                  </div>
                  <div>
                    <dt>
                      Upset <small>35% or less at opening</small>
                    </dt>
                    <dd>+2</dd>
                  </div>
                  <div>
                    <dt>Boost</dt>
                    <dd>×2</dd>
                  </div>
                </dl>
                <p>
                  Link your profile to start with 3 boosts. Earn one per set played, win or lose,
                  and one for every 3 correct standard picks.
                </p>
                <p className="muted">
                  A miss scores zero. Scores and boosts reset each event. Earlier events keep their
                  original rules.
                </p>
              </Disclosure>
            </div>
            <section className="crowd-standings-board" aria-labelledby="crowd-standings-heading">
              <h2 id="crowd-standings-heading">Club leaderboard</h2>
              <p className="muted">
                Your latest {standings.window} picks across events count equally for accuracy,
                including boosted picks. You rank as soon as your first pick settles.{' '}
                <InfoTip label="How Crowd Picks ranks spectators">
                  The ranking adds two correct and two missed picks to each record before comparing
                  accuracy, so a shorter streak carries less weight. The table shows actual picks.
                </InfoTip>
              </p>
              {standings.entries.length === 0 ? (
                <EmptyState title="No ranked spectators yet">
                  Rankings appear when a player with a linked profile gets their first result.
                </EmptyState>
              ) : (
                <table className="crowd-standings-table" aria-label="Crowd Picks standings">
                  <thead>
                    <tr>
                      <th scope="col">Rank</th>
                      <th scope="col">Player</th>
                      <th scope="col">Correct picks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {standings.entries.map(({ playerId, name, rank, correct, decided }) => (
                      <tr key={playerId}>
                        <td className="num">{rank}</td>
                        <th scope="row">
                          <Link to="/players/$playerId" params={{ playerId }}>
                            {name}
                          </Link>
                        </th>
                        <td className="num">
                          {correct} of {decided}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
