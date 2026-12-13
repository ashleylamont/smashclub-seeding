import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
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
      <PageHeader
        title="Crowd Picks"
        description="Pick the winner of a featured set before play starts."
      />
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
          </section>
          <Disclosure title="How to play">
            <ul className="crowd-standings-rules">
              <li>
                Sign in and open Crowd Picks in Event Night. Players and spectators can make free
                picks. Everyone can see who picked each side and browse public pick histories.
              </li>
              <li>
                Tap a player for a free pick, or stake 1 play point. A correct underdog pick usually
                pays more. The return shown when you pick stays locked.
              </li>
              <li>
                Start each event with 30 play points and earn 3 more when you play a set. Points are
                just for fun. A voided set returns your stake.
              </li>
              <li>
                Picks use your linked player name or a public spectator alias. Link a player profile
                to stake points and join the leaderboard.
              </li>
            </ul>
            <p className="muted">
              Organisers can open featured sets from Broadcast or turn on automatic picks for a
              singles event.
            </p>
          </Disclosure>
          <section className="crowd-standings-board" aria-labelledby="crowd-standings-heading">
            <h2 id="crowd-standings-heading">Leaderboard</h2>
            <p className="muted">
              You rank as soon as your first pick settles. Your latest {standings.window} count.{' '}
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
        </>
      )}
    </div>
  );
}
