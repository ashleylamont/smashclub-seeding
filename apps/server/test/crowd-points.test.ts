import { expect, it } from 'vitest';
import { boostSummary, eventPointsBoard, pickValues } from '../src/tournament/crowdPoints';
import { captureBaseline } from '../src/tournament/domain';
import { decideCrowdPicks, withAutomaticPicks } from '../src/tournament/crowdPicks';
import { envelope, pureBaseline } from './helpers/nativeLiveFixture';
import { crowdMarket } from '../src/tournament/crowdMarket';

it('shares legacy places for ties and excludes private, unlinked, duplicate and free picks', () => {
  const state = captureBaseline(pureBaseline());
  const match = state.matches[0]!;
  match.status = 'complete';
  match.outcome = 'played';
  match.winnerId = match.player1Id;
  state.crowdFeatures = [
    {
      player1Id: match.player1Id!,
      player2Id: match.player2Id!,
      matchId: match.id,
      stationId: null,
      closedAt: 1,
    },
  ];
  const pick = (id: string) => ({
    actorId: id,
    playerId: id,
    matchId: match.id,
    entrantId: match.player1Id!,
    publicChoice: true as const,
    wager: { stake: 1 as const, grossTenths: 19, quoteRevision: 0 },
  });
  const board = eventPointsBoard(
    {
      ...state,
      crowdPicks: [
        pick('Moss'),
        pick('Pip'),
        pick('Moss'),
        { ...pick('Free'), wager: undefined },
        { ...pick('Hidden'), publicChoice: undefined },
        pick('Unlinked'),
        { ...pick('Rain'), entrantId: match.player2Id! },
      ],
    },
    ({ actorId }) => ({
      id: actorId,
      name: actorId,
      kind: actorId === 'Unlinked' ? 'spectator' : 'player',
    }),
    new Set(['Pip']),
  );
  expect(board).toEqual([
    { rank: 1, playerId: 'Moss', name: 'Moss', own: false },
    { rank: 1, playerId: 'Pip', name: 'Pip', own: true },
    { rank: 3, playerId: 'Rain', name: 'Rain', own: false },
  ]);
});

function night() {
  const baseline = pureBaseline();
  baseline.settings.automaticCrowdPicks = true;
  baseline.crowdRules = 'boosts';
  return withAutomaticPicks(captureBaseline(baseline));
}
const picker = { actorId: 'one', playerId: 'viewer', publicChoice: true as const };
const ids = new Set([picker.playerId]);
it('holds the upset threshold fixed, even as boosted picks move the forecast', () => {
  const state = night();
  const feature = state.crowdFeatures![0]!;
  const { player1Id, player2Id, matchId } = feature;
  const opening = (openingBps: number) => ({
    ...feature,
    forecast: {
      player1Id,
      player2Id,
      source: 'forecast' as const,
      seedBps: openingBps,
      openingBps,
    },
  });
  expect(pickValues(opening(3501))).toEqual([1, 1]);
  expect(pickValues(opening(6500))).toEqual([1, 2]);
  const pick = { ...picker, matchId, entrantId: player1Id };
  const boosted = { ...pick, boost: true as const };
  expect(crowdMarket(3500, player1Id, [boosted]).sides[0].probabilityBps).toBeGreaterThan(
    crowdMarket(3500, player1Id, [pick]).sides[0].probabilityBps,
  );
  state.crowdFeatures = [opening(3500)];
  state.crowdPicks = [boosted];
  Object.assign(state.matches[0]!, { status: 'complete', winnerId: player1Id, outcome: 'played' });
  expect(boostSummary(state, ids, picker.actorId)).toMatchObject({
    score: 4,
    used: 1,
    untilNext: 3,
  });
});

it('lets a player move the last boost or keep picking standard when empty', () => {
  const state = night();
  state.crowdPicks = state
    .crowdFeatures!.slice(0, 3)
    .map((f) => ({ ...picker, matchId: f.matchId, entrantId: f.player1Id, boost: true }));
  const choose = (index: number, boost?: true, expectedPickRevision?: number) => {
    const f = state.crowdFeatures![index]!;
    return decideCrowdPicks(
      state,
      envelope(
        {
          kind: 'submitCrowdPick',
          matchId: f.matchId,
          playerId: picker.playerId,
          publicChoice: true,
          entrantId: f.player2Id,
          boost,
          expectedPickRevision,
        },
        { actorId: picker.actorId },
      ),
    );
  };
  expect(() => choose(3, true)).toThrow('No boosts left');
  expect(() => choose(0, true, 0)).not.toThrow();
  expect(() => choose(3)).not.toThrow();
});
it('gives a seven-set player 12 boosts and a spectator five with the same six correct standard picks', () => {
  const state = night();
  const played = state.matches.slice(0, 7).map((m, i) => ({
    ...m,
    player1Id: picker.playerId,
    winnerId: i % 2 ? picker.playerId : m.player2Id,
    status: 'complete' as const,
    outcome: 'played' as const,
  }));
  const predicted = state.matches.slice(0, 6).map((m) => ({
    ...m,
    id: `predicted-${m.id}`,
    status: 'complete' as const,
    outcome: 'played' as const,
    winnerId: m.player1Id,
  }));
  state.crowdFeatures = predicted.map((m) => ({
    player1Id: m.player1Id!,
    player2Id: m.player2Id!,
    matchId: m.id,
    stationId: null,
    closedAt: 1,
  }));
  state.crowdPicks = predicted.map((m) => ({ ...picker, matchId: m.id, entrantId: m.player1Id! }));
  state.matches = predicted;
  expect(boostSummary(state, ids, picker.actorId)).toMatchObject({
    score: 6,
    available: 5,
    earned: 2,
  });
  state.matches.push(...played);
  expect(boostSummary(state, ids, picker.actorId)).toMatchObject({
    score: 6,
    available: 12,
    played: 7,
  });
});
