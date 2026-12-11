import { useEffect, useState } from 'react';
import { PageHeader } from '../components/ui/PageHeader';
import { Button } from '../components/ui/Button';
import { Progress } from '../components/ui/Progress';
import { Disclosure } from '../components/ui/Disclosure';
import { PlayerHubBoard } from '../components/PlayerHubBoard';
import { LadderMatches, LadderPersonalMatch } from '../components/LadderEventAttendee';
import { LadderReportDialog } from '../components/LadderReportDialog';
import { Tab, TabList, TabPanel, Tabs } from '../components/ui/Tabs';
import { CrowdMatchPicksLink } from '../components/PublicCrowdPicks';
import { CrowdPicks } from '../components/CrowdPicks';
import { EventTwitchPromotion } from '../components/EventTwitchPromotion';
import { EventAnnouncements, MatchReportingStatus } from '../components/PlayerEventStatus';
import type { PlayerEventHub, PublicEventSnapshot } from '../lib/usePlayerEventHub';

type LadderTab = 'ladder' | 'brackets' | 'matches' | 'picks' | 'standings';
function linkedLadderTab(hash: string): LadderTab | undefined {
  switch (hash) {
    case '#event-pools':
      return 'ladder';
    case '#event-brackets':
      return 'brackets';
    case '#crowd-picks':
      return 'picks';
    case '#event-results':
      return 'standings';
    case '#event-archive':
      return 'standings';
    case '#my-matches':
    case '#what-next':
      return 'matches';
  }
}

export function LadderEventHubPage({
  hub,
  data,
  reportIntent,
}: {
  hub: PlayerEventHub;
  data: PublicEventSnapshot;
  reportIntent: number;
}) {
  const [tab, setTab] = useState<LadderTab | undefined>(
    () =>
      linkedLadderTab(window.location.hash) ??
      (new URLSearchParams(window.location.search).has('match') ? 'matches' : undefined),
  );
  const [report, setReport] = useState<{ matchId?: string } | null>(() =>
    reportIntent ? {} : null,
  );
  const [lastIntent, setLastIntent] = useState(reportIntent);
  if (reportIntent !== lastIntent) {
    setLastIntent(reportIntent);
    setReport({});
  }
  useEffect(() => {
    const linkedTab = () => {
      const requested = linkedLadderTab(window.location.hash);
      if (requested) setTab(requested);
    };
    window.addEventListener('hashchange', linkedTab);
    return () => window.removeEventListener('hashchange', linkedTab);
  }, []);
  const fields = data.qualification ?? [];
  const finals = fields.length
    ? fields.every(({ complete }) => complete)
    : data.nativeBrackets.length > 0;
  const activeTab = tab ?? (finals ? 'brackets' : hub.closed ? 'standings' : 'ladder');
  const upcoming = sortUpcomingLadderMatches(data);
  const interrupted = !hub.online || hub.publicEvent.isError;
  const hasResults = data.matches.some(({ status }) => status === 'complete');
  const openReport = (matchId?: string) => {
    if (!hub.closed) setReport({ matchId });
  };
  const boardProps = {
    data,
    selectedPool: hub.selectedPool,
    player: hub.player,
    journeyState: hub.journey?.state,
  };
  return (
    <div className="ops-page player-event-hub ladder-event-hub">
      <div className="player-event-intro">
        <PageHeader
          title={data.plan.name}
          actions={
            <Button
              id="ladder-submit-match"
              variant="primary"
              disabled={hub.closed}
              onClick={() => openReport()}
            >
              {hub.closed ? 'Reporting closed' : 'Submit match'}
            </Button>
          }
        />
        <LadderStageProgress data={data} finals={finals} closed={hub.closed} />
        <p
          className="event-connection player-event-connection"
          role={interrupted ? 'alert' : 'status'}
        >
          {interrupted
            ? 'Live updates interrupted. Scores shown may be out of date.'
            : hub.closed
              ? 'Recorded tournament results · reporting closed'
              : 'Live event · results refresh automatically'}
        </p>
      </div>
      <div className="ladder-event-summary">
        <LadderPersonalMatch hub={hub} data={data} onReport={openReport} />
        <div className="ladder-event-side">
          <EventAnnouncements data={data} now={hub.now} showEmpty />
          <Disclosure
            title="Reporting access"
            className="card ladder-reporting-info"
            defaultOpen={!hub.canWrite && !hub.closed}
          >
            {hub.claim && (
              <p>
                Your linked profile: <strong>{hub.claim.playerName}</strong>.
              </p>
            )}
            {hub.reporter && (
              <p className="muted">
                {hub.reporter === 'guest'
                  ? hub.closed
                    ? 'Viewing venue guest reports.'
                    : 'Reporting with your venue guest pass.'
                  : hub.closed
                    ? 'Viewing signed-in reports.'
                    : 'Reporting with your signed-in account.'}
              </p>
            )}
            {hub.session && hub.signedCredential && (hub.valid || hub.reporter === 'guest') && (
              <Button
                onClick={() =>
                  hub.setReportingPreference(hub.reporter === 'guest' ? 'signed-in' : 'guest')
                }
              >
                {hub.reporter === 'guest'
                  ? hub.closed
                    ? 'View signed-in reports'
                    : 'Use signed-in reporting'
                  : hub.closed
                    ? 'View guest reports'
                    : 'Use venue guest pass'}
              </Button>
            )}
            <MatchReportingStatus hub={hub} hasRecordedResults={hasResults} />
            {hub.canWrite && !hub.closed && (
              <p className="muted">
                Ready to report a score. For forfeits or corrections, ask a TO.
              </p>
            )}
            {hub.error && !hub.matches.isError && (
              <p className="error-text" role="alert">
                {hub.error}
              </p>
            )}
          </Disclosure>
        </div>
      </div>
      <Tabs value={activeTab} onValueChange={(value) => setTab(value as LadderTab)}>
        <TabList aria-label="Event Night sections" className="ladder-event-tabs">
          <Tab value="ladder">Stage 1 – Ladder</Tab>
          <Tab value="brackets">Stage 2 – Bracket</Tab>
          <Tab value="matches">Matches</Tab>
          <Tab value="picks">Crowd Picks</Tab>
          <Tab value="standings">Standings</Tab>
        </TabList>
        <TabPanel value="ladder">
          <PlayerHubBoard {...boardProps} panel="ladder" />
        </TabPanel>
        <TabPanel value="brackets">
          <PlayerHubBoard {...boardProps} panel="brackets" />
        </TabPanel>
        <TabPanel value="matches">
          <LadderMatches hub={hub} data={data} onReport={openReport} />
        </TabPanel>
        <TabPanel value="picks">
          <div className="ladder-crowd-tab">
            <CrowdPicks
              enabled={data.crowdPicksRehearsal}
              preview={data.featuredCrowdPick}
              planId={hub.planId}
              session={hub.signedIn}
              connected={!interrupted}
              closed={hub.closed}
            />
            {!data.crowdPicksRehearsal && (
              <section id="crowd-picks" className="card">
                <h2>Crowd Picks</h2>
                <p>Crowd Picks are not available for this event.</p>
              </section>
            )}
            {data.crowdPicksRehearsal && !hub.closed && (
              <section className="card ladder-upcoming-picks">
                <h2>Coming up</h2>
                {upcoming.length ? (
                  <ul>
                    {upcoming.map((match) => (
                      <li key={match.id}>
                        <div>
                          <strong>
                            {match.player1Name} vs {match.player2Name}
                          </strong>
                          <small>{match.label}</small>
                        </div>
                        {data.featuredCrowdPick?.matchId === match.id &&
                        data.featuredCrowdPick.status === 'open' ? (
                          <span className="chip">Picks open</span>
                        ) : (
                          <span className="chip">Picks not open</span>
                        )}
                        {data.crowdPickMatchIds?.includes(match.id) && (
                          <CrowdMatchPicksLink planId={hub.planId} matchId={match.id} />
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p>No upcoming pairings are published yet.</p>
                )}
                <p className="muted">
                  Pick eligibility follows the event rules for each featured match.
                </p>
              </section>
            )}
          </div>
        </TabPanel>
        <TabPanel value="standings">
          <PlayerHubBoard {...boardProps} panel="standings" />
        </TabPanel>
      </Tabs>
      <EventTwitchPromotion
        data={data}
        closed={hub.closed}
        interrupted={interrupted}
        now={hub.now}
      />
      {report && !hub.closed && (
        <LadderReportDialog
          key={report.matchId ?? 'name-first'}
          hub={hub}
          data={data}
          matchId={report.matchId}
          onClose={() => setReport(null)}
        />
      )}
    </div>
  );
}

function sortUpcomingLadderMatches(data: PublicEventSnapshot) {
  return data.matches
    .filter((match) => match.status === 'ready' && match.player1Id && match.player2Id)
    .sort((a, b) => (a.nativeRound ?? 0) - (b.nativeRound ?? 0))
    .slice(0, 6);
}

function LadderStageProgress({
  data,
  finals,
  closed,
}: {
  data: PublicEventSnapshot;
  finals: boolean;
  closed: boolean;
}) {
  const fields = data.qualification ?? [];
  const round = fields.find(({ complete }) => !complete);
  const finalMatches = data.matches.filter(({ stage }) => stage !== 'group');
  return (
    <section aria-label="Event stage and progress" className="ladder-stage-progress">
      {closed ? (
        <strong>{data.plan.status === 'cancelled' ? 'Event cancelled' : 'Event complete'}</strong>
      ) : finals ? (
        <>
          <strong>Stage 2 – Bracket</strong>
          {finalMatches.length ? (
            <>
              <span>
                {finalMatches.filter(({ status }) => status === 'complete').length} /{' '}
                {finalMatches.length} sets complete
              </span>
              <Progress
                label="Finals sets complete"
                value={finalMatches.filter(({ status }) => status === 'complete').length}
                max={finalMatches.length}
              />
            </>
          ) : (
            <p>Qualification complete. Waiting for the finals draw.</p>
          )}
        </>
      ) : (
        <>
          <strong>Stage 1 – Ladder</strong>
          {round ? (
            <>
              <span>
                Round {round.round} of {round.rounds} · {round.played} / {round.scheduled} sets
                recorded
              </span>
              <Progress
                label="Round sets recorded"
                value={round.played}
                max={Math.max(1, round.scheduled)}
              />
            </>
          ) : (
            <span>Waiting for the ladder draw.</span>
          )}
        </>
      )}
    </section>
  );
}
