import { SmashmasTerm } from '../components/SmashmasExtras';
import { PlayerHubMatches } from '../components/PlayerHubMatches';
import { EventProgress, PoolSchedule } from '../components/PoolEventStage';
import { LadderBrowseContext } from '../lib/ladderBrowse';
import { recordedPerspective } from '../lib/ladderProgress';
import { StepNavigation } from '../components/ui/StepNavigation';
import { useEffect, useState } from 'react';
import { PageHeader } from '../components/ui/PageHeader';
import { Button } from '../components/ui/Button';
import { Progress } from '../components/ui/Progress';
import { Disclosure } from '../components/ui/Disclosure';
import { PlayerHubBoard } from '../components/PlayerHubBoard';
import { LadderMatches, PersonalMatch } from '../components/EventAttendee';
import { EventReportDialog } from '../components/EventReportDialog';
import { Tab, TabList, TabPanel, Tabs } from '../components/ui/Tabs';
import { CrowdMatchPicksLink } from '../components/PublicCrowdPicks';
import { CrowdPicks } from '../components/CrowdPicks';
import { EventTwitchPromotion } from '../components/EventTwitchPromotion';
import { MatchReportingStatus } from '../components/PlayerEventStatus';
import type { PlayerEventHub, PublicEventSnapshot } from '../lib/usePlayerEventHub';

type EventTab = 'pools' | 'ladder' | 'brackets' | 'matches' | 'picks' | 'standings';
function linkedEventTab(hash: string): EventTab | undefined {
  switch (hash) {
    case '#event-pools':
    case '#what-next':
      return 'pools';
    case '#event-brackets':
      return 'brackets';
    case '#crowd-picks':
      return 'picks';
    case '#results':
    case '#event-results':
    case '#event-archive':
      return 'standings';
    case '#my-matches':
      return 'matches';
  }
}

export function EventNightPage({
  hub,
  data,
  ladder,
  reportIntent,
}: {
  hub: PlayerEventHub;
  data: PublicEventSnapshot;
  ladder: boolean;
  reportIntent: number;
}) {
  const [tab, setTab] = useState<EventTab | undefined>(
    () =>
      linkedEventTab(window.location.hash) ??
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
      const requested = linkedEventTab(window.location.hash);
      if (requested) setTab(requested);
    };
    window.addEventListener('hashchange', linkedTab);
    return () => window.removeEventListener('hashchange', linkedTab);
  }, []);
  const { finals, hasPools, hasBrackets, hasPicks, activeTab } = eventSections(
    hub,
    data,
    ladder,
    tab,
  );
  const { path, field, browse, select, drawVisit } = useRoundNavigation(
    hub,
    data,
    activeTab,
    finals,
    setTab,
  );

  const interrupted = !hub.online || hub.publicEvent.isError;

  const openReport = (matchId?: string) => {
    if (!hub.closed) setReport({ matchId });
  };
  const needsHelp = reportingNeedsHelp(hub);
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
              variant={hub.player || hub.closed ? 'default' : 'primary'}
              size={hub.player ? 'small' : 'default'}
              disabled={hub.closed}
              onClick={() => openReport()}
            >
              {hub.closed ? 'Reporting closed' : 'Submit match'}
            </Button>
          }
        />

        {(interrupted || hub.closed) && (
          <p
            className="event-connection player-event-connection"
            role={interrupted ? 'alert' : 'status'}
          >
            {interrupted
              ? 'Live updates interrupted. Scores shown may be out of date.'
              : hub.closed
                ? data.plan.status === 'cancelled'
                  ? 'Event cancelled · reporting closed'
                  : 'Recorded tournament results · reporting closed'
                : 'Live event · results refresh automatically'}
          </p>
        )}
      </div>
      <div className="ladder-event-summary">
        <PersonalMatch
          path={path}
          onBrowse={
            hasPools
              ? (id) => {
                  hub.chooseMatch(id);
                  setTab('matches');
                }
              : undefined
          }
          hub={hub}
          data={data}
          onReport={openReport}
        />
        <ReportingAccess hub={hub} ladder={ladder} needsHelp={needsHelp} />
      </div>
      {ladder ? (
        <LadderStageProgress data={data} finals={finals} closed={hub.closed} />
      ) : (
        <EventProgress data={data} selectedPool={hub.selectedPool} />
      )}
      <Tabs value={activeTab} onValueChange={(value) => setTab(value as EventTab)}>
        <TabList aria-label="Event Night sections" className="ladder-event-tabs">
          {ladder && <Tab value="ladder">Stage 1 – Ladder</Tab>}
          {hasPools && <Tab value="pools">Pools</Tab>}
          {hasBrackets && <Tab value="brackets">{ladder ? 'Stage 2 – Bracket' : 'Brackets'}</Tab>}
          <Tab value="matches">Matches</Tab>
          {hasPicks && <Tab value="picks">Crowd Picks</Tab>}
          <Tab value="standings">{ladder ? 'Standings' : 'Results'}</Tab>
        </TabList>
        {hasPools && (
          <TabPanel value="pools">
            <section
              id="what-next"
              aria-label={hub.closed ? 'Pool schedule' : 'What next'}
              className="event-pool-schedule"
            >
              <PoolSchedule hub={hub} data={data} onReport={openReport} />
            </section>
            <PlayerHubBoard {...boardProps} panel="pools" />
          </TabPanel>
        )}
        {ladder && (
          <TabPanel value="ladder">
            <LadderBrowseContext.Provider value={field ? { field, browse, select } : null}>
              <PlayerHubBoard {...boardProps} panel="ladder" />
            </LadderBrowseContext.Provider>
          </TabPanel>
        )}
        {hasBrackets && (
          <TabPanel value="brackets">
            <PlayerHubBoard key={drawVisit} {...boardProps} panel="brackets" />
          </TabPanel>
        )}
        <TabPanel value="matches">
          {ladder ? (
            <LadderMatches hub={hub} data={data} onReport={openReport} />
          ) : (
            <PlayerHubMatches hub={hub} data={data} showStatus={!needsHelp} onReport={openReport} />
          )}
        </TabPanel>
        {hasPicks && (
          <TabPanel value="picks">
            <EventPicks hub={hub} data={data} interrupted={interrupted} />
          </TabPanel>
        )}
        <TabPanel value="standings">
          <PlayerHubBoard {...boardProps} panel={ladder ? 'standings' : 'results'} />
        </TabPanel>
      </Tabs>
      <EventTwitchPromotion
        data={data}
        closed={hub.closed}
        interrupted={interrupted}
        now={hub.now}
      />
      {report && !hub.closed && (
        <EventReportDialog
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

function sortUpcomingMatches(data: PublicEventSnapshot) {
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
  const fields =
    data.plan.structureOptions?.pipeline?.qualification.kind === 'ladder'
      ? (data.qualification ?? [])
      : [];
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

function useRoundNavigation(
  hub: PlayerEventHub,
  data: PublicEventSnapshot,
  activeTab: EventTab,
  finals: boolean,
  setTab: (tab: EventTab) => void,
) {
  const fields =
    data.plan.structureOptions?.pipeline?.qualification.kind === 'ladder'
      ? (data.qualification ?? [])
      : [];
  const field =
    fields.find((field) => field.standings.some((row) => row.id === hub.player)) ??
    (fields.length === 1 ? fields[0] : undefined);
  const [selection, setSelection] = useState<{ division: string; round: number }>();
  const browse = field && selection?.division === field.division ? selection?.round : undefined;
  const select = (round: number | undefined) =>
    setSelection(field && round !== undefined ? { division: field.division, round } : undefined);
  const [drawVisit, setDrawVisit] = useState(0);
  const finalMatch = hub.playerMatches.find(
    (m) => m.stage !== 'group' && m.id === hub.nextMatch?.id,
  );
  const path = field && (
    <StepNavigation
      vertical={Boolean(hub.player)}
      label="Browse tournament rounds"
      selected={
        activeTab === 'brackets'
          ? field.rounds
          : activeTab === 'ladder'
            ? (browse ?? (field.complete ? 0 : field.round)) - 1
            : -1
      }
      steps={[
        ...Array.from({ length: field.rounds }, (_, i) => {
          const round = i + 1;
          const done = field.complete || round < field.round;
          const active =
            !done &&
            (round === field.round || field.activeRounds?.some((item) => item.round === round));
          const match = hub.playerMatches.find(
            (m) => m.stage === 'group' && m.nativeRound === round,
          );
          const id = match?.player1MemberIds?.includes(hub.player)
            ? match.player1Id
            : match?.player2MemberIds?.includes(hub.player)
              ? match.player2Id
              : hub.player;
          const result =
            match?.status === 'complete' && id ? recordedPerspective(match, id).result : undefined;
          const other = match?.player1Id === id ? match?.player2Name : match?.player1Name;
          const description =
            other ||
            (result
              ? ''
              : active
                ? 'Pairings'
                : done
                  ? 'Results'
                  : hub.closed
                    ? ''
                    : 'To be decided');
          return {
            label: `R${round}`,
            description,
            detail:
              result ??
              (done
                ? 'Done'
                : active
                  ? hub.closed
                    ? 'Last'
                    : 'Live'
                  : hub.closed
                    ? '—'
                    : round === field.round + 1
                      ? 'Next'
                      : 'Later'),
            current: active && round === field.round,
            done: done || Boolean(result),
            disabled: !done && !active,
          };
        }),
        finalStep(finalMatch, hub.player, finals, data.nativeBrackets.length > 0),
      ]}
      onSelect={(index) => {
        const bracket = index === field.rounds;
        if (bracket) setDrawVisit((visit) => visit + 1);
        setTab(bracket ? 'brackets' : 'ladder');
        if (!bracket) select(!field.complete && index + 1 === field.round ? undefined : index + 1);
        requestAnimationFrame(() => {
          if (bracket && finalMatch) {
            const card = document.querySelector<HTMLElement>(
              `#event-brackets [data-match-id="${CSS.escape(finalMatch.id)}"]`,
            );
            if (card) {
              card.focus({ preventScroll: true });
              card.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
              return;
            }
          }
          const target = document.querySelector<HTMLElement>(
            bracket ? '#event-brackets' : '[data-path-target]',
          );
          target?.focus({ preventScroll: true });
          target?.scrollIntoView({ block: 'start' });
        });
      }}
    />
  );
  return { path, field, browse, select, drawVisit };
}

function finalStep(
  match: PublicEventSnapshot['matches'][number] | undefined,
  player: string,
  finals: boolean,
  published: boolean,
) {
  if (!match)
    return {
      label: 'Finals',
      description: 'Brackets',
      detail: published ? 'Draw' : 'Preview',
      current: finals,
    };
  const first = match.player1Id === player || match.player1MemberIds?.includes(player);
  const opponent = first ? match.player2Name : match.player1Name;
  return {
    label: 'Finals',
    description: [match.label.split(' · ').at(-1), opponent].filter(Boolean).join(' · '),
    detail: match.status === 'playing' ? 'Live' : 'Draw',
    current: finals,
  };
}

function eventSections(
  hub: PlayerEventHub,
  data: PublicEventSnapshot,
  ladder: boolean,
  tab?: EventTab,
) {
  const fields = ladder ? (data.qualification ?? []) : [];
  const finals = fields.length
    ? fields.every(({ complete }) => complete)
    : data.nativeBrackets.length > 0;
  const hasPools = !ladder && data.matches.some((m) => m.stage === 'group');
  const hasBrackets =
    ladder || !hasPools || data.plan.structure !== 'round_robin' || hub.board?.hasBrackets;
  const hasPicks = ladder || data.crowdPicksRehearsal;
  const defaultTab = ladder
    ? finals
      ? 'brackets'
      : hub.closed
        ? 'standings'
        : 'ladder'
    : hub.stationId && hasPools
      ? 'pools'
      : (hub.board?.sections.find(
          (section) => section === 'results' || (section === 'pools' ? hasPools : hasBrackets),
        ) ?? 'matches');
  const requested = tab === 'pools' && ladder ? 'ladder' : tab;
  const fallback =
    (requested === 'pools' && !hasPools) ||
    (requested === 'brackets' && !hasBrackets) ||
    (requested === 'picks' && !hasPicks);
  const section = !requested || fallback ? defaultTab : requested;
  const activeTab = section === 'results' ? 'standings' : section;
  return { finals, hasPools, hasBrackets, hasPicks, activeTab };
}

function reportingNeedsHelp(hub: PlayerEventHub) {
  return Boolean(
    hub.error ||
    hub.matches.isError ||
    hub.redeeming ||
    hub.accessDenied ||
    (hub.session && !hub.valid) ||
    (!hub.playOpen && !hub.closed),
  );
}
function ReportingAccess({
  hub,
  ladder,
  needsHelp,
}: {
  hub: PlayerEventHub;
  ladder: boolean;
  needsHelp: boolean;
}) {
  const hasResults = Boolean(hub.data?.matches.some(({ status }) => status === 'complete'));
  const switchIdentity =
    hub.session && hub.signedCredential && (hub.valid || hub.reporter === 'guest');
  return (
    <div className="ladder-event-side">
      {(needsHelp || switchIdentity) && (
        <Disclosure
          title="Reporting access"
          className="card ladder-reporting-info"
          key={String(needsHelp)}
          defaultOpen={needsHelp}
        >
          {ladder && hub.claim && (
            <p>
              Your linked profile: <strong>{hub.claim.playerName}</strong>.
            </p>
          )}
          {ladder && hub.reporter && (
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
          {switchIdentity && (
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
          {(ladder || needsHelp) && (
            <MatchReportingStatus hub={hub} hasRecordedResults={hasResults} />
          )}
          {hub.error && !hub.matches.isError && (
            <p className="error-text" role="alert">
              {hub.error}
            </p>
          )}
        </Disclosure>
      )}
    </div>
  );
}

function EventPicks({
  hub,
  data,
  interrupted,
}: {
  hub: PlayerEventHub;
  data: PublicEventSnapshot;
  interrupted: boolean;
}) {
  const upcoming = sortUpcomingMatches(data);
  return (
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
          <h2>
            <SmashmasTerm festive="Next down the chimney">Coming up</SmashmasTerm>
          </h2>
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
          <p className="muted">Pick eligibility follows the event rules for each featured match.</p>
        </section>
      )}
    </div>
  );
}
