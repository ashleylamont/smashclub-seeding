import { useEffect, useId, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { InfoTip } from '../components/InfoTip';
import { Button } from '../components/ui/Button';
import { Disclosure } from '../components/ui/Disclosure';
import { EmptyState, LoadingState, Notice } from '../components/ui/Feedback';
import { PageHeader } from '../components/ui/PageHeader';
import { Switch } from '../components/ui/Switch';
import { authClient, useMyClaims } from '../lib/auth';
import { trpc } from '../lib/trpc';
import './CrowdPicksPage.css';

const standingsKey = ['crowd-standings'];

function VisibilitySetting({ userId, sessionId }: { userId: string; sessionId: string }) {
  const inputId = useId();
  const descriptionId = useId();
  const setting = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const claims = useMyClaims(userId);
  const queryKey = ['crowd-standings-preference', sessionId];
  const preference = useQuery({
    queryKey,
    queryFn: () => trpc.crowdStandings.preference.query(),
    retry: false,
  });
  const update = useMutation({
    mutationFn: (visible: boolean) => trpc.crowdStandings.setPreference.mutate({ visible }),
    onSuccess: async ({ visible }) => {
      queryClient.setQueryData(queryKey, { ...preference.data, visible });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: standingsKey }),
        queryClient.invalidateQueries({ queryKey: ['player'] }),
      ]);
    },
  });
  const available = preference.data?.enabled && preference.data.eligible;
  useEffect(() => {
    if (available && window.location.hash === '#crowd-picks-visibility')
      setting.current?.scrollIntoView();
  }, [available]);

  if (preference.isPending) return <LoadingState>Loading your visibility setting…</LoadingState>;
  if (preference.isError)
    return (
      <Notice tone="warning">
        Your visibility setting could not be loaded.{' '}
        <Button variant="plain" onClick={() => void preference.refetch()}>
          Try again
        </Button>
      </Notice>
    );
  if (!preference.data.enabled) return null;
  if (!preference.data.eligible)
    return (
      <p className="muted">
        {claims.data?.some(({ status }) => status === 'pending') ? (
          <>
            Your profile link is waiting for approval. <Link to="/me">View profile claim</Link>
          </>
        ) : (
          <>
            <Link to="/me">Link your player profile</Link> to make picks.
          </>
        )}
      </p>
    );
  return (
    <div ref={setting} id="crowd-picks-visibility" className="card crowd-standings-preference">
      <div className="crowd-standings-toggle">
        <label htmlFor={inputId}>Show my Crowd Picks stats publicly</label>
        <Switch
          id={inputId}
          aria-describedby={descriptionId}
          checked={preference.data.visible}
          disabled={update.isPending}
          onCheckedChange={(visible) => update.mutate(visible)}
        />
      </div>
      <p id={descriptionId} className="muted">
        Your accuracy appears on your profile and the leaderboard by default. Switch this off to
        keep it private.
      </p>
      {update.isError && <Notice tone="danger">Couldn’t save your setting. Try again.</Notice>}
    </div>
  );
}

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
          <div className="ui-actions">
            <Button asChild variant="primary">
              <Link to="/play">Find an event</Link>
            </Button>
            {!session && (
              <Button asChild>
                <Link to="/login" search={{ crowdPicks: 'home' }}>
                  Sign in to pick
                </Link>
              </Button>
            )}
          </div>
          <Disclosure title="How to play">
            <ul className="crowd-standings-rules">
              <li>Sign in with a linked player profile and open a featured set in Event Night.</li>
              <li>
                Tap a player for a free pick, or stake 1 play point. A correct underdog pick usually
                pays more. The return shown when you pick stays locked.
              </li>
              <li>
                Start each event with 30 play points and earn 3 more when you play a set. Points are
                just for fun. A voided set returns your stake.
              </li>
              <li>
                Recent accuracy is public by default. You can change that here after signing in.
              </li>
            </ul>
            <p className="muted">
              Organisers can open picks for a ready singles set in the Broadcast desk.
            </p>
          </Disclosure>
          {session && (
            <VisibilitySetting
              key={session.session.id}
              userId={session.user.id}
              sessionId={session.session.id}
            />
          )}
          <section className="crowd-standings-board" aria-labelledby="crowd-standings-heading">
            <h2 id="crowd-standings-heading">Leaderboard</h2>
            <p className="muted">
              Make {standings.minimum} settled picks to rank. Your latest {standings.window} count.{' '}
              <InfoTip label="How Crowd Picks ranks spectators">
                The ranking adds two correct and two missed picks to each record before comparing
                accuracy, so a shorter streak carries less weight. The table shows actual picks.
              </InfoTip>
            </p>
            {standings.entries.length === 0 ? (
              <EmptyState title="No ranked spectators yet">
                The first rankings will appear after enough picks have settled.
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
