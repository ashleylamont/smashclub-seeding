import '../pages/EventLive.css';
import { EventBracketLane, EventPlacementMatches } from './EventBracketLane';
import { Progress } from './ui/Progress';
import { Button } from './ui/Button';
import { bracketFeedLabels, liveBracketLanes } from '../lib/eventBracket';
import { isKnockout } from '@smashclub/shared';
import { hasExportableBracket, type BracketGraphicContext } from '../lib/bracketGraphic';
import { BracketGraphic } from './BracketGraphic';
import type { LiveMatch, PoolQualifierSlot } from '../lib/eventDisplay';
import type { MatchPlayerPreview } from '../lib/playerHubView';
import { poolStandings } from '../lib/eventQueue';
import { poolTitle, usesOpenPools } from '../lib/poolFlow';
import { CharacterIcons } from './CharacterIcons';
import { EventEntrantName } from './PlayerProfilePreview';

export type DisplayStation = {
  id: string;
  name: string;
  status?: 'free' | 'occupied';
  currentMatchId?: string | null;
};
export type PoolSchedule = {
  division: string;
  poolIndex: number;
  active: boolean;
  stationIds: string[];
};
export type NativeBracketView = {
  id: string;
  division: string;
  stage: string;
  title?: string;
  rankStart?: number;
  entrantIds: string[];
  complete: boolean;
  winnerId: string | null;
  standings: { playerId: string; place: number }[];
  qualifierSlots?: PoolQualifierSlot[];
};
export function EventStations({
  stations,
  matches,
}: {
  stations: DisplayStation[];
  matches: LiveMatch[];
}) {
  return (
    <section className="event-stations">
      <h2>Stations</h2>
      {stations.length ? (
        <div className="event-station-grid">
          {stations.map((station) => {
            const match = matches.find((item) =>
              station.currentMatchId
                ? item.id === station.currentMatchId
                : item.stationId === station.id && item.status === 'playing',
            );
            const occupied = station.status === 'occupied' || Boolean(match);
            return (
              <article
                className={`event-station ${occupied ? 'is-occupied' : ''}`}
                key={station.id}
              >
                <div>
                  <h3>{station.name}</h3>
                  <span>{occupied ? 'Playing now' : 'Free'}</span>
                </div>
                {match ? (
                  <p>
                    {match.player1Name}{' '}
                    <strong>
                      {match.score1 ?? '–'} : {match.score2 ?? '–'}
                    </strong>{' '}
                    {match.player2Name}
                  </p>
                ) : (
                  <p>Ask a TO for your next match.</p>
                )}
              </article>
            );
          })}
        </div>
      ) : (
        <p className="event-live-note">
          Station assignments will appear here when the organisers add setups.
        </p>
      )}
    </section>
  );
}
export function EventPools({
  matches,
  placements = [],
  schedules,
  stations,
  recordedOnly,
  structure,
  showPlayerPreviews,
  profileMemberNames,
}: {
  matches: LiveMatch[];
  placements?: readonly { division: string; poolIndex: number; playerId: string; place: number }[];
  schedules: PoolSchedule[];
  stations: DisplayStation[];
  recordedOnly: boolean;
  structure?: string;
  showPlayerPreviews: boolean;
  profileMemberNames?: Readonly<Record<string, string>>;
}) {
  const pools = poolStandings(matches);
  if (!pools.length) return null;
  return (
    <section className="event-pool-progress">
      <h2>Pool progress & standings</h2>
      <p className="event-live-note">
        {recordedOnly
          ? 'Recorded sets in confirmed pool order where available. Other records are sorted by wins, then game difference.'
          : 'These are live set records, ordered by wins then game difference. Ties and final places are confirmed by the organisers below.'}
      </p>
      <div className="event-results-grid">
        {pools.map((pool) => {
          const key = `${pool.division}:${pool.poolIndex}`;
          const title = poolTitle(key, structure, 'heading');
          // A recorded tie can have a published decision that the set scores cannot express.
          const places = new Map(
            placements
              .filter(
                (place) => place.division === pool.division && place.poolIndex === pool.poolIndex,
              )
              .map((place) => [place.playerId, place.place]),
          );
          const players =
            recordedOnly && pool.players.every(({ id }) => places.has(id))
              ? [...pool.players].sort((a, b) => places.get(a.id)! - places.get(b.id)!)
              : pool.players;
          const schedule = schedules.find(
            (item) => item.division === pool.division && item.poolIndex === pool.poolIndex,
          );
          const names =
            schedule?.stationIds
              .map((id) => stations.find((item) => item.id === id)?.name)
              .filter(Boolean) ?? [];
          return (
            <article className="event-pool" key={key}>
              <header>
                <h3>{title}</h3>
                <span>
                  {recordedOnly
                    ? pool.complete === pool.total
                      ? 'All sets recorded'
                      : 'Pool closed'
                    : schedule?.active === false
                      ? 'On hold'
                      : pool.complete === pool.total
                        ? 'All sets recorded'
                        : 'Active'}
                </span>
              </header>
              <p>
                {pool.complete} / {pool.total} sets recorded
                {!recordedOnly &&
                  (names.length ? ` · ${names.join(', ')}` : ' · Any available station')}
              </p>
              <Progress
                value={pool.complete}
                max={Math.max(1, pool.total)}
                label={`${poolTitle(key, structure, 'caption')} progress`}
              />
              <div className="event-pool-table">
                <table>
                  <thead>
                    <tr>
                      <th>{profileMemberNames ? 'Team' : 'Player'}</th>
                      <th>
                        <abbr title="Sets won">W</abbr>
                      </th>
                      <th>
                        <abbr title="Sets lost">L</abbr>
                      </th>
                      <th>
                        <abbr title="Game difference">+/−</abbr>
                      </th>
                      <th>
                        {recordedOnly ? 'No result' : <abbr title="Matches remaining">Left</abbr>}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {players.map((player) => {
                      const match = matches.find(
                        (item) => item.player1Id === player.id || item.player2Id === player.id,
                      );
                      const first = match?.player1Id === player.id;
                      const memberIds = first ? match.player1MemberIds : match?.player2MemberIds;
                      const characters = first ? match.player1Characters : match?.player2Characters;
                      return (
                        <tr key={player.id}>
                          <th scope="row">
                            <EventEntrantName
                              entrantId={player.id}
                              singlesPreview={showPlayerPreviews}
                              memberIds={memberIds}
                              memberNames={profileMemberNames}
                              name={player.name}
                            />
                            <CharacterIcons slugs={characters ?? []} />
                          </th>
                          <td>{player.wins}</td>
                          <td>{player.losses}</td>
                          <td>
                            {player.differential > 0 ? '+' : ''}
                            {player.differential}
                          </td>
                          <td>{player.remaining}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
export function EventBrackets({
  title = 'Brackets',
  brackets,
  matches,
  entrants,
  linked,
  recordedOnly = false,
  graphicContext,
  canPreviewMatchPlayer,
  profileMemberNames,
  showSeeds = false,
  highlightEntrants,
  singleBracketTitle,
  bracketPicker,
}: {
  title?: string | null;
  brackets: NativeBracketView[];
  matches: LiveMatch[];
  entrants: { id: string; name: string }[];
  linked: { division: string; stage: string; slug: string | null }[];
  recordedOnly?: boolean;
  graphicContext?: Omit<BracketGraphicContext, 'scope'> & { structure?: string };
  canPreviewMatchPlayer?: MatchPlayerPreview;
  profileMemberNames?: Readonly<Record<string, string>>;
  showSeeds?: boolean;
  highlightEntrants?: ReadonlySet<string>;
  singleBracketTitle?: string;
  bracketPicker?: React.ReactNode;
}) {
  if (!brackets.length && !linked.some((item) => item.slug)) return null;
  const names = new Map(entrants.map((player) => [player.id, player.name]));
  // A single group's picker already names the bracket above every match.
  const labels = bracketFeedLabels(matches);
  if (singleBracketTitle) {
    for (const [id, label] of labels) {
      if (label) labels.set(id, label.replace(/^[^·]+ · /, ''));
    }
  }
  return (
    <section
      className="event-brackets live-event-brackets"
      data-single-bracket={Boolean(singleBracketTitle) || undefined}
    >
      {title && <h2>{title}</h2>}
      {brackets.map((bracket) => {
        const games = matches.filter((match) => match.nativeBracketId === bracket.id);
        const progression = games.filter((match) => !match.placement);
        const seeds = showSeeds
          ? new Map(bracket.entrantIds.map((id, index) => [id, index + 1]))
          : undefined;
        const open =
          usesOpenPools(graphicContext?.structure) || isKnockout(graphicContext?.structure);
        const division = open ? 'Open' : bracket.division;
        const stage = bracket.stage === 'main' ? 'Championship' : 'Consolation';
        const scope =
          bracket.title ??
          `${division === 'upper' ? 'Upper' : division === 'lower' ? 'Lower' : division} ${stage.toLowerCase()}`;
        return (
          <article className="event-bracket" key={bracket.id}>
            <header>
              {bracketPicker ?? (
                <h3>{singleBracketTitle ?? bracket.title ?? `${division} · ${stage}`}</h3>
              )}
              {graphicContext && hasExportableBracket(games) && (
                <BracketGraphic context={{ ...graphicContext, scope }} matches={games} />
              )}
              {bracket.qualifierSlots?.some((slot) => slot.status !== 'resolved') && (
                <p className="event-live-note">
                  {recordedOnly
                    ? 'Pool-place labels show unfilled positions from the recorded draw.'
                    : 'Qualification is pending. Pool-place labels reserve draw positions; they do not assign a player or award a bye.'}
                </p>
              )}
              {bracket.complete && (
                <p>
                  {bracket.winnerId ? (
                    <>
                      Winner · <strong>{names.get(bracket.winnerId) ?? 'Player'}</strong>
                    </>
                  ) : bracket.entrantIds.length ? (
                    'No champion — remaining entrants withdrew; no contest.'
                  ) : (
                    'Empty bracket — no entrants.'
                  )}
                </p>
              )}
            </header>
            {bracket.complete && bracket.entrantIds.length === 1 && bracket.winnerId && (
              <p className="event-live-note">One entrant advances without a played set.</p>
            )}
            {!games.length &&
              !(bracket.complete && bracket.entrantIds.length === 1 && bracket.winnerId) && (
                <p className="event-live-note">
                  {bracket.complete || recordedOnly
                    ? 'No sets in this bracket.'
                    : 'The draw will appear when the organisers publish the bracket.'}
                </p>
              )}
            {new Set(games.map((match) => match.nativeRound)).size > 1 && (
              <p className="event-live-note">Scroll sideways to follow later rounds.</p>
            )}
            {liveBracketLanes(progression).map((lane) => (
              <EventBracketLane
                key={lane.key}
                matches={lane.matches}
                lane={lane.key}
                title={lane.title}
                label={`${scope} ${lane.title || 'bracket rounds'}`}
                labels={labels}
                recordedOnly={recordedOnly}
                canPreviewMatchPlayer={canPreviewMatchPlayer}
                profileMemberNames={profileMemberNames}
                seedByEntrant={seeds}
                highlightEntrants={highlightEntrants}
                roundTitles={
                  showSeeds &&
                  !lane.title &&
                  new Set(lane.matches.map((game) => game.nativeRound)).size === 3
                    ? ['Quarter-finals', 'Semi-finals', 'Final']
                    : undefined
                }
              />
            ))}
            <EventPlacementMatches
              entrants={bracket.entrantIds.length}
              rankStart={bracket.rankStart}
              matches={games.filter((match) => match.placement)}
              labels={labels}
              recordedOnly={recordedOnly}
              canPreviewMatchPlayer={canPreviewMatchPlayer}
              profileMemberNames={profileMemberNames}
              seedByEntrant={seeds}
              highlightEntrants={highlightEntrants}
            />
            {bracket.complete && bracket.standings.length > 0 && (
              <p className="event-live-note">
                Final placings:{' '}
                {bracket.standings
                  .map((place) => `${place.place}. ${names.get(place.playerId) ?? 'Player'}`)
                  .join(' · ')}
              </p>
            )}
          </article>
        );
      })}
      {linked.some((item) => item.slug) && (
        <nav className="event-bracket-links" aria-label="Challonge brackets">
          {linked
            .filter((item) => item.slug)
            .map((item) => (
              <Button asChild key={`${item.division}:${item.stage}`}>
                <a
                  href={`https://challonge.com/${encodeURIComponent(item.slug!)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {item.division} ·{' '}
                  {item.stage === 'main' ? 'Groups & championship' : 'Consolation'} ↗
                </a>
              </Button>
            ))}
        </nav>
      )}
    </section>
  );
}
