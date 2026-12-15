import type { PlayedSet, RankedRecapFact, RecapHistory, RecapPlayerRef } from './recap';

export type NightStory =
  | {
      kind: 'marathon';
      tournamentId: null;
      player: RecapPlayerRef;
      count: number;
      total: number;
      record: boolean;
    }
  | { kind: 'everyone_won'; tournamentId: null; finishers: number; games: number; pairings: number }
  | { kind: 'debut_winners'; tournamentId: null; winners: RecapPlayerRef[]; debuts: number }
  | { kind: 'warm_up'; tournamentId: string; player: RecapPlayerRef; losses: number; wins: number }
  | {
      kind: 'countdown' | 'giant_killer';
      tournamentId: string;
      player: RecapPlayerRef;
      seed: number;
      opponents: number[];
    }
  | {
      kind: 'last_ticket';
      tournamentId: string;
      player: RecapPlayerRef;
      start: number;
      before: number;
      cut: number;
      opponent: RecapPlayerRef;
      score: string;
    };

export interface NightDraw {
  finishers: string[];
  brackets: { tournamentId: string; seeds: string[]; rankStart?: number }[];
  ladder?: { start: string[]; before: string[]; final: string[]; round: number };
}

type Add = (story: NightStory, id: string, weight: number) => void;
type Run = { player: RecapPlayerRef; sets: PlayedSet[] };

function playerRuns(played: readonly PlayedSet[]) {
  const runs = new Map<string, Run>();
  for (const set of played)
    for (const { playerId, name, companyCode, characters } of [set.winner, set.loser]) {
      if (!playerId) continue;
      const run = runs.get(playerId) ?? {
        player: { playerId, name, companyCode, characters },
        sets: [] as PlayedSet[],
      };
      run.sets.push(set);
      runs.set(playerId, run);
    }
  return runs;
}

function marathon(runs: Map<string, Run>, history: RecapHistory | undefined, add: Add) {
  const counts = [...runs].map(([id, run]) => ({
    id,
    run,
    count: run.sets.filter((s) => s.scoreKnown && s.winnerGames === 2 && s.loserGames === 1).length,
  }));
  const max = Math.max(4, ...counts.map((c) => c.count));
  for (const { id, run, count } of counts) {
    if (count !== max) continue;
    const previous = history?.mostDeciders;
    const record = previous !== undefined && previous > 0 && count > previous;
    add(
      {
        kind: 'marathon',
        tournamentId: null,
        player: run.player,
        total: run.sets.length,
        count,
        record,
      },
      id,
      record ? 0.98 : 0.81,
    );
  }
}

function bracketStories(draw: NightDraw, runs: Map<string, Run>, add: Add) {
  const champions: RecapPlayerRef[] = [];
  for (const { tournamentId, seeds, rankStart } of draw.brackets) {
    for (const [index, id] of seeds.entries()) {
      const run = runs.get(id);
      if (!run) continue;
      const { player, sets } = run;
      const finals = sets
        .filter(
          (s) =>
            s.set.tournamentId === tournamentId &&
            s.set.resultStage === 'final' &&
            !s.set.placement,
        )
        .sort((a, b) => (a.set.round ?? 0) - (b.set.round ?? 0));
      if (!finals.length) continue;
      const champion = finals.some((s) => s.winner.playerId === id && s.winner.finalRank === 1);
      if (champion) champions.push(player);
      const seed = index + 1;
      const beaten = finals
        .filter((s) => s.winner.playerId === id)
        .map((s) => seeds.indexOf(s.loser.playerId!) + 1);
      const upsets = [...new Set(beaten.filter((n) => n > 0 && n * 2 <= seed))];
      if (
        champion &&
        rankStart === 1 &&
        sets.every((s) => s.winner.playerId === id) &&
        beaten.slice(-3).join(',') === '3,2,1'
      ) {
        add({ kind: 'countdown', player, tournamentId, seed, opponents: beaten.slice(-3) }, id, 1);
      } else if (upsets.length >= 2) {
        add({ kind: 'giant_killer', player, tournamentId, seed, opponents: upsets }, id, 0.88);
      }
      if (!champion) continue;
      const ordered = [...sets].sort(
        (a, b) =>
          Number(a.set.resultStage === 'final') - Number(b.set.resultStage === 'final') ||
          (a.set.round ?? 0) - (b.set.round ?? 0),
      );
      if (
        ordered.some((s) => !s.scoreKnown || !s.set.round || s.set.round < 0) ||
        new Set(ordered.map((s) => `${s.set.resultStage  }:${  s.set.round}`)).size !== ordered.length
      )
        continue;
      const losses = ordered.findIndex((s) => s.winner.playerId === id);
      const wins = sets.length - losses;
      if (
        losses >= 2 &&
        wins >= 3 &&
        ordered.slice(0, losses).every((s) => s.loserGames === 0) &&
        ordered.slice(losses).every((s) => s.winner.playerId === id)
      ) {
        add({ kind: 'warm_up', tournamentId, player, losses, wins }, id, 0.94);
      }
    }
  }
  return champions;
}

function cutStories(draw: NightDraw, runs: Map<string, Run>, add: Add) {
  const ladder = draw.ladder;
  if (!ladder || ladder.round < 2) return;
  for (const { tournamentId, seeds, rankStart } of draw.brackets) {
    if (!rankStart) continue;
    const cut = rankStart + seeds.length - 1;
    const id = ladder.final[cut - 1];
    if (!id || !seeds.includes(id) || cut >= ladder.final.length) continue;
    const run = runs.get(id);
    const start = ladder.start.indexOf(id) + 1;
    const before = ladder.before.indexOf(id) + 1;
    const win = run?.sets.find(
      (s) => s.set.ladder && s.set.round === ladder.round && s.winner.playerId === id,
    );
    if (!run || !start || before <= cut || !win?.scoreKnown) continue;
    const { playerId, name, companyCode, characters } = win.loser;
    add(
      {
        kind: 'last_ticket',
        player: run.player,
        tournamentId,
        start,
        before,
        cut,
        opponent: { playerId, name, companyCode, characters },
        score: `${win.winnerGames  }–${  win.loserGames}`,
      },
      id,
      0.92,
    );
  }
}

export function nightStories(
  played: readonly PlayedSet[],
  history?: RecapHistory,
  draw?: NightDraw,
) {
  const facts: RankedRecapFact[] = [];
  const add: Add = (fact, id, notability) =>
    facts.push({ id: `${fact.kind  }:${  id}`, notability, fact });
  const runs = playerRuns(played);
  marathon(runs, history, add);
  if (!draw) return facts;
  const champions = bracketStories(draw, runs, add);
  cutStories(draw, runs, add);
  if (history) {
    const newcomers = new Set([...runs.keys()].filter((id) => !history.priorSetCounts.has(id)));
    const winners = champions.filter((p) => newcomers.has(p.playerId!));
    if (winners.length)
      add(
        { kind: 'debut_winners', tournamentId: null, winners, debuts: newcomers.size },
        'night',
        0.9,
      );
  }
  if (
    draw.finishers.length >= 4 &&
    draw.finishers.every((id) => runs.get(id)?.sets.some((s) => s.winner.playerId === id)) &&
    played.every((s) => s.scoreKnown && s.winner.playerId && s.loser.playerId)
  ) {
    const games = played.reduce((sum, s) => sum + s.winnerGames + s.loserGames, 0);
    const pairings = new Set(
      played.map((s) => [s.winner.playerId, s.loser.playerId].sort().join(':')),
    ).size;
    add(
      {
        kind: 'everyone_won',
        tournamentId: null,
        finishers: draw.finishers.length,
        games,
        pairings,
      },
      'night',
      0.96,
    );
  }
  return facts;
}
