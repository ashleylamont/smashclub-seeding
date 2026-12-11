import type { qualificationStandings } from '@smashclub/tournament-formats';

export type LadderEntrant = ReturnType<typeof qualificationStandings>[number];
type Pair = [string, string];

const EARLY_RATING_GAP = 150;
const SEARCH_LIMIT = 4096;
const EARLY_CANDIDATE_LIMIT = 24;
type SearchBudget = { remaining: number };

/** A bounded search may defer an early call. After the round settles, the
 * ordinary draw can complete a field that has exhausted its fresh opponents. */
export function freshLadderDraw(field: LadderEntrant[], byeCount: number, allowRematches = false) {
  return boundedLadderDraw(field, byeCount, { remaining: SEARCH_LIMIT }, allowRematches);
}

function ratingGap(a: LadderEntrant, b: LadderEntrant) {
  return Math.abs(a.rating - b.rating);
}

function boundedLadderDraw(
  field: LadderEntrant[],
  byeCount: number,
  budget: SearchBudget,
  allowRematches = false,
  maxGap = Infinity,
) {
  const eligible = (a: LadderEntrant, b: LadderEntrant) =>
    (allowRematches || !a.opponents.has(b.id)) && ratingGap(a, b) <= maxGap;

  const search = (remaining: LadderEntrant[]): Pair[] | undefined => {
    const [first, ...others] = remaining;
    if (!first) return [];
    if (--budget.remaining < 0) return;
    // A threshold search can immediately reject an isolated entrant. Prefer
    // the most constrained entrant to avoid exploring equivalent dead ends.
    let entrant = first;
    let opponents = others;
    if (Number.isFinite(maxGap)) {
      const neighbors = new Map<LadderEntrant, LadderEntrant[]>();
      let fewest = remaining.length;
      for (const candidate of remaining) {
        const choices = remaining.filter(
          (other) => candidate !== other && eligible(candidate, other),
        );
        if (!choices.length) return;
        neighbors.set(candidate, choices);
        if (choices.length < fewest) {
          entrant = candidate;
          fewest = choices.length;
        }
      }
      // Every disconnected component must itself have an even field; otherwise
      // no matching at this threshold is possible, however its pairs are chosen.
      const unseen = new Set(remaining);
      for (const start of remaining) {
        if (!unseen.delete(start)) continue;
        const component = [start];
        for (const member of component) {
          for (const other of neighbors.get(member)!) {
            if (unseen.delete(other)) component.push(other);
          }
        }
        if (component.length % 2) return;
      }
      opponents = remaining.filter((candidate) => candidate !== entrant);
    }
    const next = opponents
      .filter((candidate) => eligible(entrant, candidate))
      .sort(
        (a, b) =>
          Number(entrant.opponents.has(a.id)) - Number(entrant.opponents.has(b.id)) ||
          ratingGap(entrant, a) - ratingGap(entrant, b) ||
          a.seed - b.seed,
      );
    for (const opponent of next) {
      const tail = search(opponents.filter((candidate) => candidate !== opponent));
      if (tail) return [[entrant.id, opponent.id], ...tail];
      if (budget.remaining < 0) return;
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
    if (budget.remaining < 0) return;
  }
}

/** The maximum pair gap in the best feasible fresh draw. Feasibility is
 * monotonic in the gap, including when one eligible bye must be assigned. */
function minimumFreshGap(field: LadderEntrant[], byeCount: number, budget: SearchBudget) {
  const gaps = [
    ...new Set([
      0,
      ...field.flatMap((a, index) =>
        field.slice(index + 1).flatMap((b) => (a.opponents.has(b.id) ? [] : [ratingGap(a, b)])),
      ),
    ]),
  ].sort((a, b) => a - b);
  let low = 0;
  let high = gaps.length - 1;
  let best: number | undefined;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const gap = gaps[middle]!;
    if (boundedLadderDraw(field, byeCount, budget, false, gap)) {
      best = gap;
      high = middle - 1;
    } else {
      if (budget.remaining < 0) return;
      low = middle + 1;
    }
  }
  return best;
}

export function earlyLadderPair(
  field: LadderEntrant[],
  ready: ReadonlySet<string>,
  byeCount: number,
  searchLimit = SEARCH_LIMIT,
) {
  const idle = field.filter(({ id }) => ready.has(id));
  const candidates = idle.flatMap((a, index) =>
    idle.slice(index + 1).flatMap((b) => {
      const gap = ratingGap(a, b);
      return !a.opponents.has(b.id) && gap <= EARLY_RATING_GAP ? [{ a, b, gap }] : [];
    }),
  );
  candidates.sort((a, b) => a.gap - b.gap || a.a.seed - b.a.seed || a.b.seed - b.b.seed);
  if (!candidates.length) return;
  // Use one bounded search for the comparison and all candidate completions.
  // No worsening is allowed, and we defer when optimality cannot be established.
  const budget = { remaining: searchLimit };
  const optimum = minimumFreshGap(field, byeCount, budget);
  if (optimum === undefined) return;
  for (const { a, b, gap } of candidates.slice(0, EARLY_CANDIDATE_LIMIT)) {
    if (gap > optimum) break;
    const remaining = field.filter((entrant) => entrant !== a && entrant !== b);
    if (boundedLadderDraw(remaining, byeCount, budget, false, optimum)) return [a.id, b.id] as Pair;
    if (budget.remaining < 0) return;
  }
}
