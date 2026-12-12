import { chooseOption, matchCard } from '../test-support/controls';
import { rpcProcedures, rpcValue } from '../test-support/rpcBatch';
import type { trpc } from '../src/lib/trpc';
import { test, expect, type APIRequestContext } from '@playwright/test';

type Match = {
  id: string;
  label: string;
  revision: number;
  status: string;
  outcome: string | null;
  player1Id: string | null;
  player2Id: string | null;
  nativeBracketId: string | null;
  division: string;
  poolIndex: number | null;
};
type Snapshot = {
  publicCode: number;
  matches: Match[];
  nativeBrackets: { complete: boolean; winnerId: string | null }[];
  plan: { status: string; bracketMode: string };
};
type Overview = {
  brackets: { slug: string; isComplete: boolean }[];
  divisions: {
    division: string;
    players: {
      place: number | null;
      wins: number;
      losses: number;
      poolWins: number;
      poolLosses: number;
      bracketWins: number;
      bracketLosses: number;
    }[];
  }[];
  warnings: string[];
};
async function query<T>(request: APIRequestContext, procedure: string, input?: object): Promise<T> {
  const response = await request.get(`/api/trpc/${procedure}`, {
    params: input ? { input: JSON.stringify(input) } : {},
    timeout: 15_000,
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).result.data as T;
}
async function mutate<T>(request: APIRequestContext, procedure: string, data: object): Promise<T> {
  const response = await request.post(`/api/trpc/${procedure}`, { data, timeout: 15_000 });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).result.data as T;
}

test('native event progresses from pools through reviewed finals to public club results', async ({
  baseURL,
  browser,
  page,
}, testInfo) => {
  // Rehearse every pool/finals result plus publication and correction through Act.
  // Bound individual API calls above while allowing the complete night on CI.
  test.setTimeout(180_000);
  await page.request.post('/api/auth/sign-in/email', {
    data: { email: 'admin@smashclub.dev', password: 'devpassword123' },
  });
  const plans = await query<{ id: string; name: string }[]>(
    page.request,
    'admin.eventPlanner.plans',
  );
  const source = plans.find((plan) => plan.name === 'Nemesis · Rehearsal Night')!;
  const roster = await query<{
    entries: { playerId: string; playerName: string; companyId: string | null }[];
  }>(page.request, 'admin.eventPlanner.plan', { planId: source.id });
  const name = 'Native finals reliability rehearsal';
  const { planId } = await mutate<{ planId: string }>(
    page.request,
    'admin.eventPlanner.createPlan',
    {
      name,
      bracketMode: 'native',
      eventDate: '2026-09-10T08:00:00.000Z',
      upperTargetSize: 7,
      rows: roster.entries.slice(0, 14).map((entry, index) => ({
        lineNumber: index + 1,
        rawInput: entry.playerName,
        cleanedName: entry.playerName,
        playerId: entry.playerId,
        companyId: entry.companyId ?? null,
        resolutionMethod: 'manual',
        divisionPreference: 'auto',
      })),
    },
  );
  for (const procedure of [
    'admin.eventPlanner.freezeRoster',
    'admin.eventPlanner.generatePools',
    'eventOps.softLockPools',
    'eventOps.prepare',
  ])
    await mutate(page.request, procedure, {
      planId,
      ...(procedure === 'eventOps.softLockPools' ? { confirm: true } : {}),
    });
  await mutate(page.request, 'eventOps.settings', { planId, published: true, playerReports: true });
  let snapshot = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
  expect(snapshot.plan.bracketMode).toBe('native');
  await page.goto(`/live/${planId}`);
  await expect(page.getByRole('heading', { name })).toBeVisible();
  await expect(page.locator('.event-pool')).toHaveCount(4);
  await expect(page.getByRole('tab', { name: 'Matches', exact: true })).toBeVisible();
  type Pool = {
    poolIndex: number;
    members: { playerId: string }[];
    matchRevisions: { id: string; revision: number }[];
    placementRevision: string;
  };
  type Planner = { divisions: { division: string; pools: Pool[] }[] };
  await page.reload();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  const before = await query<Planner>(page.request, 'admin.eventPlanner.plan', { planId });
  const first = snapshot.matches[0]!;
  const firstOrder = before.divisions
    .find((division) => division.division === first.division)!
    .pools.find((pool) => pool.poolIndex === first.poolIndex)!
    .members.map((member) => member.playerId);
  const firstWins = firstOrder.indexOf(first.player1Id!) < firstOrder.indexOf(first.player2Id!);
  await page.goto(`/admin/event-operations?plan=${planId}`);
  await chooseOption(
    page
      .getByRole('tabpanel', { name: 'Run matches' })
      .getByRole('combobox', { name: 'View', exact: true }),
    'all',
  );
  const firstCard = matchCard(page, first.id);
  await firstCard.getByRole('button', { name: 'Finish match', exact: true }).click();
  await firstCard
    .locator('input[type="number"]')
    .nth(0)
    .fill(firstWins ? '2' : '0');
  await firstCard
    .locator('input[type="number"]')
    .nth(1)
    .fill(firstWins ? '0' : '2');
  await firstCard.getByRole('button', { name: 'Confirm result', exact: true }).click();
  await expect(page.locator('.ops-notice')).toContainText('Score recorded locally');
  snapshot = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
  expect(snapshot.matches.find((match) => match.id === first.id)?.status).toBe('complete');
  const finishPools = async (division: string) => {
    const current = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
    for (const match of current.matches.filter(
      (m) => !m.nativeBracketId && m.division === division && m.status !== 'complete',
    )) {
      const order = before.divisions
        .find((item) => item.division === match.division)!
        .pools.find((pool) => pool.poolIndex === match.poolIndex)!
        .members.map((member) => member.playerId);
      const firstWins = order.indexOf(match.player1Id!) < order.indexOf(match.player2Id!);
      const input = {
        matchId: match.id,
        expectedRevision: match.revision,
        requestId: `native-pool-${match.id}`,
        score1: firstWins ? 2 : 0,
        score2: firstWins ? 0 : 2,
        outcome: 'played',
      };
      const recorded = await mutate(page.request, 'eventOps.reportScore', input);
      expect(await mutate(page.request, 'eventOps.reportScore', input)).toEqual(recorded);
    }
  };
  await finishPools('upper');
  // A score correction invalidates old placement revisions; the final reviewed
  // order is based on the corrected persisted match, before finals are drawn.
  const currentPools = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
  const corrected = currentPools.matches.find((match) => match.id === first.id)!;
  await mutate(page.request, 'eventOps.reportScore', {
    matchId: corrected.id,
    expectedRevision: corrected.revision,
    requestId: 'native-correction',
    score1: firstWins ? 2 : 1,
    score2: firstWins ? 1 : 2,
    outcome: 'played',
  });
  const stale = await page.request.post('/api/trpc/eventOps.reportScore', {
    data: {
      matchId: first.id,
      expectedRevision: first.revision,
      requestId: 'stale-native-client',
      score1: 2,
      score2: 0,
      outcome: 'played',
    },
  });
  expect(stale.status()).toBe(409);
  const confirmPools = async (division: string) => {
    const scored = await query<Planner>(page.request, 'admin.eventPlanner.plan', { planId });
    const pools = scored.divisions.find((item) => item.division === division)!.pools;
    await mutate(page.request, 'admin.eventPlanner.savePoolPlacements', {
      planId,
      division,
      pools: pools.map((pool) => ({
        poolIndex: pool.poolIndex,
        playerIdsInOrder: pool.members.map((member) => member.playerId),
        expectedMatchRevisions: pool.matchRevisions,
        expectedPlacementRevision: pool.placementRevision,
      })),
    });
  };
  await confirmPools('upper');
  await page.goto(`/live/${planId}`);
  await page.getByRole('tab', { name: 'Results', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Confirmed pool standings' })).toBeVisible();
  await expect(page.locator('.event-pool-results .event-prize')).toHaveCount(2);
  await page.goto(`/admin/event-operations?plan=${planId}`);
  await chooseOption(
    page
      .getByRole('tabpanel', { name: 'Run matches' })
      .getByRole('combobox', { name: 'View', exact: true }),
    'all',
  );
  await expect(page.getByText('Challonge integration', { exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Standings / draw', exact: true }).click();
  const finals = page.locator('section.card').filter({
    has: page.getByRole('heading', { name: 'Championship and consolation', exact: true }),
  });
  await finals.getByRole('button', { name: 'Preview finals', exact: true }).click();
  await expect(
    finals.getByRole('heading', { name: 'upper championship · 4 entrants' }),
  ).toBeVisible();
  await expect(finals).toContainText('Bye');
  await finals.getByRole('button', { name: 'Compare seeding and byes' }).first().click();
  const comparison = finals.getByRole('region', { name: 'Finals seeding comparison' });
  await expect(comparison.getByRole('columnheader', { name: 'Combined score' })).toBeVisible();
  await expect(comparison.getByRole('row')).toHaveCount(5);
  await expect(finals.getByText(/lower championship is waiting for/)).toBeVisible();
  const createReady = async () => {
    await finals.getByRole('button', { name: 'Create ready finals', exact: true }).click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Confirm', exact: true })
      .click();
    await expect(finals.getByRole('status')).toContainText('Ready finals created');
  };
  await createReady();
  snapshot = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
  expect(snapshot.nativeBrackets).toHaveLength(2);
  expect(
    snapshot.matches.some(
      (m) => m.division === 'lower' && !m.nativeBracketId && m.status !== 'complete',
    ),
  ).toBe(true);
  const visitor = await browser.newContext({ baseURL });
  try {
    const board = await visitor.newPage();
    await board.goto(`/play/${planId}`);
    const progress = board.getByRole('complementary', { name: 'Event progress' });
    const complete = snapshot.matches.filter((match) => match.status === 'complete').length;
    await expect(progress).toContainText(
      `Event progress · ${complete} / ${snapshot.matches.length} sets complete`,
    );
    await expect(progress.getByRole('progressbar')).toHaveAccessibleDescription(
      'The remaining finals draws are pending.',
    );
    await testInfo.attach('rolling-finals-while-lower-pools-active', {
      body: await board.screenshot(),
      contentType: 'image/png',
    });
  } finally {
    await visitor.close();
  }
  const early = snapshot.matches.find(
    (m) => m.division === 'upper' && m.nativeBracketId && m.status === 'ready',
  )!;
  await mutate(page.request, 'eventOps.reportScore', {
    matchId: early.id,
    expectedRevision: early.revision,
    requestId: 'early-upper-final',
    score1: 2,
    score2: 1,
    outcome: 'played',
  });
  const playedUpper = (
    await query<Snapshot>(page.request, 'eventOps.snapshot', { planId })
  ).matches.find((m) => m.id === early.id)!;
  await finishPools('lower');
  await confirmPools('lower');
  await finals.getByRole('button', { name: 'Preview finals', exact: true }).click();
  await expect(
    finals.getByRole('heading', { name: 'upper championship · 4 entrants · Created' }),
  ).toBeVisible();
  await createReady();
  snapshot = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
  expect(snapshot.nativeBrackets).toHaveLength(4);
  expect(snapshot.matches.find((m) => m.id === early.id)).toMatchObject({
    player1Id: playedUpper.player1Id,
    player2Id: playedUpper.player2Id,
    revision: playedUpper.revision,
    status: 'complete',
  });
  for (let round = 0; round < 5; round++) {
    snapshot = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
    const ready = snapshot.matches.filter(
      (match) => match.nativeBracketId && match.status === 'ready',
    );
    if (!ready.length) break;
    for (const match of ready)
      await mutate(page.request, 'eventOps.reportScore', {
        matchId: match.id,
        expectedRevision: match.revision,
        requestId: crypto.randomUUID(),
        score1: 2,
        score2: 1,
        outcome: 'played',
      });
  }
  expect(snapshot.nativeBrackets).toHaveLength(4);
  expect(snapshot.nativeBrackets.every((bracket) => bracket.complete && bracket.winnerId)).toBe(
    true,
  );
  const played = snapshot.matches.filter((match) => match.outcome === 'played');
  const poolGames = played.filter((match) => !match.nativeBracketId).length;
  const finalsGames = played.length - poolGames;
  await finals.getByRole('button', { name: 'Finalize native results', exact: true }).click();
  const confirmation = page.getByRole('alertdialog');
  await expect(confirmation).toContainText('Finalize all results and end live scoring?');
  await confirmation.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(finals.getByRole('status')).toContainText('Event finalized');
  await expect(
    page.getByText('Live play ended. Score corrections are in Standings / draw.', { exact: true }),
  ).toBeVisible();
  expect(await mutate(page.request, 'eventOps.native.finalize', { planId })).toMatchObject({
    alreadyFinalized: true,
  });
  await page.reload();
  await expect(
    page.getByText('Live play ended. Score corrections are in Standings / draw.', { exact: true }),
  ).toBeVisible();
  await page.goto(`/live/${planId}`);
  await page.getByRole('tab', { name: 'Brackets', exact: true }).click();
  await expect(page.locator('.event-bracket')).toHaveCount(4);
  await expect(page.getByText('The next set is coming.', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Report score', exact: true })).toHaveCount(0);
  await expect(page.locator('.event-bracket').first()).toContainText('Winner');
  await expect(page.locator('a[href*="challonge.com"]')).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath('native-completed-night.png'),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('native-completed-night-mobile.png'),
    fullPage: true,
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  const sealed = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
  expect(sealed.plan.status).toBe('complete');
  expect(sealed.publicCode).toBe(snapshot.publicCode);
  expect(String(sealed.publicCode)).toMatch(/^[1-9]\d{6,7}$/);
  await page.goto(`/e/${sealed.publicCode}#results`);
  await expect(page).toHaveURL(
    (url) => url.pathname === `/play/${planId}` && url.hash === '#results',
  );
  await expect(page.getByRole('tab', { name: 'Results', selected: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Recorded results' })).toBeVisible();
  await page.goto('/admin/tournaments');
  const resultRow = page.getByRole('row').filter({ hasText: `${name} Upper Main` });
  await expect(resultRow).toContainText('Saved in Nemesis');
  await resultRow.getByRole('link', { name: 'Nemesis event results →' }).click();
  await expect(page).toHaveURL(/\/events\/nemesis_/);
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  const slug = decodeURIComponent(new URL(page.url()).pathname.split('/').at(-1)!);
  const overview = await query<Overview>(page.request, 'public.eventOverview', { slug });
  expect(overview.warnings).toEqual([]);
  expect(overview.brackets).toHaveLength(4);
  expect(overview.brackets.every((bracket) => bracket.isComplete)).toBe(true);
  expect(
    overview.divisions.map((division) => [division.division, division.players.length]),
  ).toEqual([
    ['upper', 7],
    ['lower', 7],
  ]);
  const results = overview.divisions.flatMap((division) => division.players);
  expect(results.every((player) => player.place !== null)).toBe(true);
  expect(results.reduce((sum, player) => sum + player.wins, 0)).toBe(played.length);
  expect(results.reduce((sum, player) => sum + player.losses, 0)).toBe(played.length);
  expect(results.reduce((sum, player) => sum + player.poolWins, 0)).toBe(poolGames);
  expect(results.reduce((sum, player) => sum + player.poolLosses, 0)).toBe(poolGames);
  expect(results.reduce((sum, player) => sum + player.bracketWins, 0)).toBe(finalsGames);
  expect(results.reduce((sum, player) => sum + player.bracketLosses, 0)).toBe(finalsGames);
  const divisionStandings = page.locator('.section > .table-scroll .event-standings');
  await expect(divisionStandings).toHaveCount(2);
  await expect(divisionStandings.locator('tbody tr')).toHaveCount(14);
  await page.getByRole('link', { name: 'Recap →', exact: true }).click();
  await expect(page).toHaveURL(/\/recaps\/nemesis_/);
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
  await expect(page.locator('.recap-podiums .podium')).toHaveCount(4);
  await expect(page.locator('.recap-bracket-list li')).toHaveCount(4);
  await expect(page.locator('.recap-progress-chip')).toHaveCount(0);
  await page.goto(`/admin/event-operations?plan=${planId}&view=draw`);
  const correction = page
    .locator('section.card')
    .filter({ has: page.getByRole('heading', { name: 'Published results and corrections' }) });
  await expect(correction).toContainText('Result revision 1 published.');
  await expect(finals).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Finalize native results' })).toHaveCount(0);
  const correctedMatch = played.find((m) => m.nativeBracketId)!;
  const sealedOverview = () =>
    query<Awaited<ReturnType<typeof trpc.eventOps.live.overview.query>>>(
      page.request,
      'eventOps.live.overview',
      { planId },
    );
  const original = await sealedOverview();
  const originalMatch = original.matches.find((m) => m.id === correctedMatch.id)!;
  await chooseOption(
    correction.getByRole('combobox', { name: 'Completed match' }),
    correctedMatch.id,
  );
  await correction.locator('input[type="number"]').nth(0).fill('3');
  await correction.locator('input[type="number"]').nth(1).fill('1');
  await correction.getByLabel('Ruling reason').fill('The TO reviewed the final game count.');

  // An assigned organiser publishes while the admin's original draft is still open.
  await mutate(page.request, 'eventOps.assignTo', { planId, email: 'organiser@smashclub.dev' });
  const organiser = await browser.newContext({ baseURL });
  try {
    const signedIn = await organiser.request.post('/api/auth/sign-in/email', {
      data: { email: 'organiser@smashclub.dev', password: 'devpassword123' },
    });
    expect(signedIn.ok()).toBe(true);
    await mutate(organiser.request, 'eventOps.live.command', {
      planId,
      requestId: crypto.randomUUID(),
      command: {
        kind: 'replaceResult',
        resultId: original.publication!.resultId,
        reason: 'The assigned organiser checked the scoresheet.',
        corrections: [
          {
            matchId: originalMatch.id,
            expectedRevision: originalMatch.revision,
            outcome: 'played',
            score1: 4,
            score2: 0,
          },
        ],
      },
    });
  } finally {
    await organiser.close();
  }

  await expect(correction).toContainText('Result revision 2 published.');
  const publish = correction.getByRole('button', { name: 'Publish reviewed correction' });
  await expect(publish).toBeDisabled();
  await expect(correction).toContainText('4–0');
  await expect(correction.locator('input[type="number"]').nth(0)).toHaveValue('3');
  await expect(correction.locator('input[type="number"]').nth(1)).toHaveValue('1');
  await correction.getByRole('button', { name: 'Keep draft for revision 2' }).click();

  const procedure = 'eventOps.live.command';
  type Input = Parameters<typeof trpc.eventOps.live.command.mutate>[0];
  type Reply = Awaited<ReturnType<typeof trpc.eventOps.live.command.mutate>>;
  const attempts: Input[] = [];
  const replies: Reply[] = [];
  await page.route(
    (url) => rpcProcedures(url.href).includes(procedure),
    async (route) => {
      const input = route.request();
      attempts.push(rpcValue<Input>(input.url(), input.postDataJSON(), procedure));
      const response = await route.fetch();
      expect(response.ok(), await response.text()).toBe(true);
      replies.push(
        rpcValue<{ result: { data: Reply } }>(input.url(), await response.json(), procedure).result
          .data,
      );
      if (attempts.length === 1) await route.abort('connectionreset');
      else await route.fulfill({ response });
    },
  );
  await publish.click();
  const retry = correction.getByRole('button', { name: 'Retry correction' });
  await expect(retry).toBeEnabled();
  await expect(correction).toContainText('Result revision 3 published.');
  await retry.click();
  await expect(correction.getByRole('combobox', { name: 'Completed match' })).toContainText(
    'Choose a match',
  );
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(replies[1]?.receipt).toEqual(replies[0]?.receipt);
  const final = await sealedOverview();
  expect(final.publication?.revision).toBe(3);
  expect(final.matches.find(({ id }) => id === correctedMatch.id)).toMatchObject({
    player1Id: originalMatch.player1Id,
    player2Id: originalMatch.player2Id,
    score1: 3,
    score2: 1,
  });
  const replaced = await query<Overview>(page.request, 'public.eventOverview', { slug });
  expect(replaced.brackets).toHaveLength(4);
  expect(replaced.divisions.flatMap((d) => d.players).reduce((sum, p) => sum + p.wins, 0)).toBe(
    played.length,
  );
  expect(replaced.warnings).toEqual([]);
  await page.goto(`/recaps/${slug}`);
  await expect(page.locator('.recap-podiums .podium')).toHaveCount(4);
});
