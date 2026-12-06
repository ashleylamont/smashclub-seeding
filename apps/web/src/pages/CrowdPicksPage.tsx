import { useId } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { InfoTip } from '../components/InfoTip';
import { Button } from '../components/ui/Button';
import { EmptyState, LoadingState, Notice } from '../components/ui/Feedback';
import { PageHeader } from '../components/ui/PageHeader';
import { Switch } from '../components/ui/Switch';
import { authClient } from '../lib/auth';
import { trpc } from '../lib/trpc';
import './CrowdPicksPage.css';

const standingsKey = ['crowd-standings'];

function VisibilitySetting({ sessionId }: { sessionId: string }) {
  const inputId = useId();
  const descriptionId = useId();
  const queryClient = useQueryClient();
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
        <Link to="/me">Link a verified player profile</Link> to share your Crowd Picks stats.
      </p>
    );
  return (
    <div className="card crowd-standings-preference">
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
        Share your recent accuracy on your profile and your leaderboard position once you qualify.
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
        title="Crowd Picks leaderboard"
        description="Predict featured sets in Event Night with free picks or play points."
        actions={
          <Button asChild>
            <Link to="/play">Event Night</Link>
          </Button>
        }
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
          <p className="muted">
            Ranked on the latest {standings.window} settled picks. At least {standings.minimum} are
            needed to rank.{' '}
            <InfoTip label="How Crowd Picks ranks spectators">
              The ranking adds two correct and two missed picks to each record before comparing
              accuracy, so a shorter streak carries less weight. The table shows actual picks.
            </InfoTip>
          </p>
          {standings.entries.length === 0 ? (
            <EmptyState title="No ranked spectators yet">
              Spectators appear here once they’ve shared their stats and have enough settled picks.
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
          {session && <VisibilitySetting key={session.session.id} sessionId={session.session.id} />}
        </>
      )}
    </div>
  );
}
