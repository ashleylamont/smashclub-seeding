import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isCharacterSlug } from '@smashclub/shared';
import type { LiveMatch } from '../lib/eventDisplay';
import { linkedFinalCaption } from '../lib/linkedFinalCaption';
import { matchParticipantName, matchPresentation } from '../lib/matchPresentation';
import { FIGHTER_ART_CREDIT } from '../lib/resultGraphic';
import { NemesisMark } from './NemesisMark';
import './IntermissionRecentResults.css';

const sides = [0, 1] as const;

// Tints belong to the club portrait. Result contrast stays independent of fighter choice.
const portraitTints = {
  coral:
    'diddy-kong dr-mario incineroar ken mario mii-brawler ness piranha-plant pokemon-trainer rob roy ryu shulk villager',
  amber:
    'bowser bowser-jr daisy donkey-kong duck-hunt fox isabelle king-dedede lucas olimar pac-man pichu pikachu samus simon wario',
  aqua: 'king-k-rool little-mac luigi palutena rosalina-and-luma toon-link wii-fit-trainer yoshi young-link',
  blue: 'captain-falcon chrom falco greninja ice-climbers ike link lucario lucina marth mega-man mii-swordfighter richter sheik snake sonic zero-suit-samus',
  violet:
    'bayonetta cloud dark-pit dark-samus ganondorf meta-knight mewtwo mii-gunner mr-game-and-watch ridley robin wolf',
  rose: 'corrin inkling jigglypuff kirby peach pit zelda',
};
const tintBySlug = new Map(
  Object.entries(portraitTints).flatMap(([tone, slugs]) =>
    slugs.split(' ').map((slug) => [slug, tone] as const),
  ),
);

function mainCharacter(match: LiveMatch, side: 0 | 1) {
  const id = side === 0 ? match.player1Id : match.player2Id;
  const slug = (side === 0 ? match.player1Characters : match.player2Characters)?.[0];
  return id && slug && isCharacterSlug(slug) ? slug : undefined;
}

/** Art is an optional decoration. Reveal it only after the exact local asset decodes. */
function useMainPortraits(slugKey: string) {
  const [portraits, setPortraits] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!slugKey) return;
    let current = true;
    void import('../lib/resultGraphicBundledArt')
      .then(async ({ bundledResultPortraitUrl }) => {
        const images = await Promise.all(
          slugKey.split(',').map(async (slug) => {
            const url = bundledResultPortraitUrl(slug);
            if (!url || !current || new URL(url, location.href).origin !== location.origin) return;
            const image = new Image();
            image.src = url;
            try {
              await image.decode();
              return [slug, url] as const;
            } catch {
              return undefined;
            }
          }),
        );
        if (current)
          setPortraits(Object.fromEntries(images.filter((image) => image !== undefined)));
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [slugKey]);
  return portraits;
}

/** Polling, portrait decoding and page rotation must not replay a result. */
function useResultArrival(order: string, reduced: boolean) {
  const grid = useRef<HTMLDivElement>(null);
  const previous = useRef<string[]>([]);
  useLayoutEffect(() => {
    const host = grid.current;
    const children = Array.from(host?.querySelectorAll<HTMLElement>('[data-match-id]') ?? []);
    const before = previous.current;
    previous.current = children.map((card) => card.dataset.matchId!);
    const [first] = children;
    if (!host || reduced || !before.length || !first || before.includes(first.dataset.matchId!))
      return;
    if (!first.querySelector('.intermission-recent-score')) return;

    // Measure once at the actual source size. A one-column or very tall card
    // stays in its slot, and the headline and QR are outside this grid.
    const { clientWidth: width, clientHeight: height } = host;
    const scale = Math.min(
      1.8,
      (width * 0.92) / first.offsetWidth,
      (height * 0.88) / first.offsetHeight,
    );
    const spotlight = scale > 1.1 && host.hasAttribute('data-grid') && width > 640;
    // Read every slot before writing transforms. Wrap into the next row locally.
    const offsets = children.slice(1).map((card) => {
      const source = children[before.indexOf(card.dataset.matchId!)];
      return source?.offsetTop === card.offsetTop ? source.offsetLeft - card.offsetLeft : -20;
    });
    if (spotlight) {
      first.style.setProperty('--arrival-x', `${(width - first.offsetWidth) / 2}px`);
      first.style.setProperty('--arrival-y', `${(height - first.offsetHeight) / 2}px`);
      first.style.setProperty('--arrival-scale', String(scale));
    }
    first.dataset.arrival = spotlight ? 'spotlight' : 'slot';
    const shifts = offsets.map((dx, index) => {
      return children[index + 1]!.animate(
        [{ transform: `translateX(${dx}px)` }, { transform: 'none' }],
        {
          duration: 580,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        },
      );
    });
    return () => {
      shifts.forEach((animation) => animation.cancel());
      delete first.dataset.arrival;
      first.style.removeProperty('--arrival-x');
      first.style.removeProperty('--arrival-y');
      first.style.removeProperty('--arrival-scale');
    };
  }, [order, reduced]);
  return grid;
}

export function IntermissionRecentResults({
  matches,
  labelledBy,
  reduced,
}: {
  matches: readonly LiveMatch[];
  labelledBy: string;
  reduced: boolean;
}) {
  const results = matches.filter(({ status }) => status === 'complete');
  const grid = useResultArrival(JSON.stringify(results.map(({ id }) => id)), reduced);
  const cards = results.map((match) => {
    const result = matchPresentation(match, true);
    const winnerKnown = Boolean(
      match.winnerId && [match.player1Id, match.player2Id].includes(match.winnerId),
    );
    const players = sides.flatMap((side) => {
      const id = side === 0 ? match.player1Id : match.player2Id;
      if (!id || (result.kind === 'bye' && match.winnerId && id !== match.winnerId)) return [];
      const score = side === 0 ? match.score1 : match.score2;
      return [
        {
          side,
          name: matchParticipantName(match, side),
          winner: id === match.winnerId,
          score:
            result.showScores && score !== null && Number.isInteger(score) && score >= 0
              ? score
              : null,
          main: mainCharacter(match, side),
        },
      ];
    });
    const status =
      result.kind === 'played'
        ? players.some(({ score }) => score !== null)
          ? null
          : 'Result recorded'
        : result.status;
    // Keep player names and scores still while the local portraits decode.
    const withPortraits = players.some(({ main }) => Boolean(main));
    return { match, result, players, winnerKnown, status, withPortraits };
  });
  const slugs = [
    ...new Set(cards.flatMap(({ players }) => players.flatMap(({ main }) => (main ? [main] : [])))),
  ].sort();
  const portraits = useMainPortraits(slugs.join(','));
  const hasArt = slugs.some((slug) => portraits[slug]);
  return (
    <section className="intermission-recent" aria-labelledby={labelledBy}>
      {cards.length ? (
        <div
          ref={grid}
          className="intermission-recent-cards"
          data-count={cards.length}
          data-grid={cards.length > 3 || undefined}
        >
          {cards.map(({ match, result, players, winnerKnown, status, withPortraits }) => (
            <article
              className="intermission-recent-card"
              key={match.id}
              data-match-id={match.id}
              data-long-names={players.some(({ name }) => name.length > 90) || undefined}
            >
              <header>
                <h2>{linkedFinalCaption(match)?.text ?? match.label}</h2>
                {status && <strong>{status}</strong>}
              </header>
              {players.length > 0 && (
                <div className="intermission-recent-players" data-count={players.length}>
                  {players.map(({ side, name, winner, score, main }) => (
                    <div
                      className="intermission-recent-fighter"
                      data-winner={winner || undefined}
                      data-tint={main && tintBySlug.get(main)}
                      key={side}
                    >
                      {withPortraits && (
                        <div className="intermission-recent-art">
                          {main && portraits[main] ? (
                            <img src={portraits[main]} alt="" draggable={false} />
                          ) : (
                            <NemesisMark />
                          )}
                        </div>
                      )}
                      <p>{name}</p>
                      {score !== null && (
                        <b className="intermission-recent-score" aria-label={`Score ${score}`}>
                          {score}
                        </b>
                      )}
                      {winner && (
                        <strong className="intermission-recent-winner">
                          {result.kind === 'bye' || result.kind === 'forfeit'
                            ? 'Advances'
                            : 'Winner'}
                        </strong>
                      )}
                      {result.kind === 'forfeit' && winnerKnown && !winner && (
                        <span className="intermission-recent-winner">Forfeits</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </article>
          ))}
        </div>
      ) : (
        <p>No recorded results yet.</p>
      )}
      {slugs.length > 0 && (
        <p className="intermission-recent-credit">{hasArt && FIGHTER_ART_CREDIT}</p>
      )}
    </section>
  );
}
