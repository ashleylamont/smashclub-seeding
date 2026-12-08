import type { qualificationStandings } from '@smashclub/tournament-formats';

export type LadderEntrant = ReturnType<typeof qualificationStandings>[number];
type Pair = [string, string];

const EARLY_RATING_GAP = 150;
const SEARCH_LIMIT = 4096;

/** A bounded search may defer an early call. After the round settles, the
 * ordinary draw can complete a field that has exhausted its fresh opponents. */
export function freshLadderDraw(field: LadderEntrant[], byeCount: number, allowRematches = false) {
  let budget = SEARCH_LIMIT;
  const search = (remaining: LadderEntrant[]): Pair[] | undefined => {
    const [first, ...others] = remaining;
    if (!first) return [];
    if (--budget < 0) return;
    const next = others
      .filter((entrant) => allowRematches || !first.opponents.has(entrant.id))
      .sort(
        (a, b) =>
          Number(first.opponents.has(a.id)) - Number(first.opponents.has(b.id)) ||
          Math.abs(a.rating - first.rating) - Math.abs(b.rating - first.rating) ||
          a.seed - b.seed,
      );
    for (const opponent of next) {
      const tail = search(others.filter((entrant) => entrant !== opponent));
      if (tail) return [[first.id, opponent.id], ...tail];
      if (budget < 0) return;
    }
  };

  const ordered = [...field].sort((a, b) => b.rating - a.rating || a.seed - b.seed);
  if (ordered.length % 2 === 0) {
    const pairs = search(ordered);
    return pairs && { pairs, bye: undefined };
  }

  const candidates = ordered
    .filter((entrant) => entrant.byes === byeCount)
    .sort((a, b) => a.wins + a.byes - b.wins - b.byes || a.rating - b.rating || a.seed - b.seed);
  for (const bye of candidates) {
    const pairs = search(ordered.filter((entrant) => entrant !== bye));
    if (pairs) return { pairs, bye: bye.id };
    if (budget < 0) return;
  }
}

export function earlyLadderPair(
  field: LadderEntrant[],
  ready: ReadonlySet<string>,
  byeCount: number,
) {
  const idle = field.filter(({ id }) => ready.has(id));
  const candidates = idle.flatMap((a, index) =>
    idle.slice(index + 1).flatMap((b) => {
      const gap = Math.abs(a.rating - b.rating);
      return !a.opponents.has(b.id) && gap <= EARLY_RATING_GAP ? [{ a, b, gap }] : [];
    }),
  );
  candidates.sort((a, b) => a.gap - b.gap || a.a.seed - b.a.seed || a.b.seed - b.b.seed);
  // Prefer deferring an early call to exploring a large number of speculative draws.
  for (const { a, b } of candidates.slice(0, 24)) {
    const remaining = field.filter((entrant) => entrant !== a && entrant !== b);
    if (freshLadderDraw(remaining, byeCount)) return [a.id, b.id] as Pair;
  }
}
