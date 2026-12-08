import { matchParticipantName, matchPresentation } from '../lib/matchPresentation';
import { linkedFinalCaption } from '../lib/linkedFinalCaption';
import { poolKey, poolTitle, usesOpenPools } from '../lib/poolFlow';
import { CharacterIcons } from './CharacterIcons';
import { EventEntrantName } from './PlayerProfilePreview';
import type { LiveMatch } from '../lib/eventDisplay';
import type { MatchPlayerPreview } from '../lib/playerHubView';
export function MatchCard({
  match,
  station,
  nextMatch,
  structure,
  canPreviewMatchPlayer,
  profileMemberNames,
  crowdPicksLink,
}: {
  match: LiveMatch;
  station?: string;
  nextMatch?: LiveMatch;
  structure?: string;
  canPreviewMatchPlayer?: MatchPlayerPreview;
  profileMemberNames?: Readonly<Record<string, string>>;
  crowdPicksLink?: React.ReactNode;
}) {
  const presentation = matchPresentation(match);
  const linked = linkedFinalCaption(match);
  const pool = poolKey(match);
  const redundantPoolCaption =
    pool &&
    match.poolIndex !== null &&
    usesOpenPools(structure) &&
    match.label === `Open pool ${match.poolIndex + 1}`;
  const caption = station || linked?.identifier || (redundantPoolCaption ? null : match.label);
  return (
    <article className={`event-match ${match.status === 'playing' ? 'is-playing' : ''}`}>
      <div className="event-match-meta">
        <span>
          {linked?.context ??
            (pool
              ? poolTitle(pool, structure, 'heading')
              : `${match.division} · ${match.stage === 'group' ? 'Pool —' : match.stage}`)}
        </span>
        {caption && <span>{caption}</span>}
      </div>
      {[
        {
          characters: match.player1Characters,
          id: match.player1Id,
          memberIds: match.player1MemberIds,
          score: match.score1,
        },
        {
          characters: match.player2Characters,
          id: match.player2Id,
          memberIds: match.player2MemberIds,
          score: match.score2,
        },
      ].map((p, i) => (
        <div
          className={`event-contender ${match.status === 'complete' && p.id && p.id === match.winnerId ? 'is-winner' : ''}`}
          key={i}
        >
          <span>
            <EventEntrantName
              entrantId={p.id}
              singlesPreview={canPreviewMatchPlayer?.(match, i === 0 ? 0 : 1)}
              memberIds={p.memberIds}
              memberNames={profileMemberNames}
              name={matchParticipantName(match, i === 0 ? 0 : 1)}
            />
            <CharacterIcons slugs={p.characters ?? []} />
          </span>
          {presentation.showScores && <strong>{p.score ?? '—'}</strong>}
        </div>
      ))}
      {presentation.result && <p>{presentation.result}</p>}
      {nextMatch && (
        <p>
          Next: {nextMatch.label} · {matchPresentation(nextMatch).title}
        </p>
      )}
      {presentation.status && <span className="event-match-status">{presentation.status}</span>}
      {crowdPicksLink}
    </article>
  );
}
