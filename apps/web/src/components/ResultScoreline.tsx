import { isCharacterSlug } from '@smashclub/shared';
import { FIGHTER_ART_CREDIT } from '../lib/resultGraphic';
import type { LiveMatch } from '../lib/eventDisplay';
import './ResultScoreline.css';

// The small crops keep a whole draw of results cheap to browse on a phone.
// The slugs are profile artwork, independent of any reported characters.
const portraits = import.meta.glob<string>(
  '/node_modules/smash-ultimate-assets/portraits/small/*.png',
  { eager: true, exhaustive: true, import: 'default', query: '?url&no-inline' },
);
function portrait(slug?: string) {
  if (!slug || !isCharacterSlug(slug)) return;
  return portraits[
    `/node_modules/smash-ultimate-assets/portraits/small/${slug.replaceAll('-', '_')}.png`
  ];
}

export function ResultArtCredit() {
  return <small className="event-result-credit">{FIGHTER_ART_CREDIT}</small>;
}

export function ResultScoreline({ match }: { match: LiveMatch }) {
  if (match.score1 == null || match.score2 == null) return <p>Result recorded</p>;
  if (!match.winnerId || ![match.player1Id, match.player2Id].includes(match.winnerId))
    return (
      <p>
        Confirmed result: {match.score1} – {match.score2}
      </p>
    );
  const winner = match.player1Id === match.winnerId ? match.player1Name : match.player2Name;
  return (
    <div className="event-scoreline">
      <span className="visually-hidden">
        Confirmed result: {match.score1} – {match.score2}
      </span>
      <div className="event-scoreline-art" aria-hidden="true">
        {([0, 1] as const).map((side) => {
          const image = portrait(
            (side === 0 ? match.player1Characters : match.player2Characters)?.[0],
          );
          const won = match.winnerId === (side === 0 ? match.player1Id : match.player2Id);
          return (
            <div key={side} data-winner={won || undefined}>
              {image && (
                <img
                  alt=""
                  loading="lazy"
                  decoding="async"
                  src={image}
                  onError={(event) => (event.currentTarget.hidden = true)}
                />
              )}
              <b>{side === 0 ? match.score1 : match.score2}</b>
            </div>
          );
        })}
      </div>
      <strong>Winner: {winner}</strong>
    </div>
  );
}
