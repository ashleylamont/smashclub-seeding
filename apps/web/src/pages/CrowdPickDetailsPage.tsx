import { Link, useParams } from '@tanstack/react-router';
import { Button } from '../components/ui/Button';
import { EmptyState, LoadingState, Notice } from '../components/ui/Feedback';
import { PageHeader } from '../components/ui/PageHeader';
import { CrowdMatchPickers, CrowdPickHistory } from '../components/PublicCrowdPicks';
import { useCrowdMatchPicks, usePublicPickHistory } from '../lib/publicCrowdPicks';
import './CrowdPicksPage.css';

export function CrowdMatchPage() {
  const { planId, matchId } = useParams({ from: '/crowd-picks/matches/$planId/$matchId' });
  const match = useCrowdMatchPicks(planId, matchId);
  if (match.isPending) return <LoadingState>Loading match picks…</LoadingState>;
  if (match.isError) return <Notice tone="warning">Match picks could not be loaded.</Notice>;
  if (!match.data) return <EmptyState title="No Crowd Picks for this set" />;
  const { eventName, sides, status } = match.data;
  return (
    <div className="crowd-standings-page">
      <PageHeader title={sides.map(({ name }) => name).join(' vs ')} description={eventName} />
      <h2>Who picked whom</h2>
      <CrowdMatchPickers sides={sides} />
      <div className="ui-actions">
        <Button asChild variant={status === 'open' ? 'primary' : 'default'}>
          <Link to="/play/$planId" params={{ planId }} hash="crowd-picks">
            {status === 'open' ? 'Go to Crowd Picks' : 'Back to Event Night'}
          </Link>
        </Button>
      </div>
    </div>
  );
}

export function CrowdSpectatorPage() {
  const { spectatorId } = useParams({ from: '/crowd-picks/spectators/$spectatorId' });
  const history = usePublicPickHistory({ spectatorId });
  if (history.isPending) return <LoadingState>Loading pick history…</LoadingState>;
  if (history.isError) return <Notice tone="warning">The pick history could not be loaded.</Notice>;
  if (!history.data) return <EmptyState title="No public picks for this spectator" />;
  return (
    <div className="crowd-standings-page">
      <PageHeader title={history.data.name} description="Crowd Picks history" />
      <CrowdPickHistory picks={history.data.picks} />
    </div>
  );
}
