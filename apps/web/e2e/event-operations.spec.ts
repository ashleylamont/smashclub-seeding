import { chooseScore, chooseOption, matchCard } from '../test-support/controls';
import { test, expect, type APIRequestContext } from '@playwright/test';

type Match = {
  id: string;
  label: string;
  status: string;
  division: string;
  revision: number;
  stationId: string | null;
  player1Id: string;
  player2Id: string;
  score1: number | null;
};
type Snapshot = {
  matches: Match[];
  stations: { id: string; name: string }[];
  reports?: { id: string; matchId: string; status: string }[];
};
const password = 'devpassword123';
async function signIn(request: APIRequestContext, email: string) {
  const response = await request.post('/api/auth/sign-in/email', { data: { email, password } });
  expect(response.ok(), await response.text()).toBe(true);
}
async function query<T>(request: APIRequestContext, procedure: string, input?: object): Promise<T> {
  const response = await request.get(`/api/trpc/${procedure}`, {
    params: input ? { input: JSON.stringify(input) } : {},
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).result.data as T;
}
async function mutate(request: APIRequestContext, procedure: string, data: object) {
  return request.post(`/api/trpc/${procedure}`, { data });
}

test('rehearsal: two TOs, immediate scoring, station safety, public board and OBS', async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(120_000);
  await signIn(page.request, 'admin@smashclub.dev');
  const plans = await query<{ id: string; name: string }[]>(
    page.request,
    'admin.eventPlanner.plans',
  );
  const plan = plans.find((plan) => plan.name === 'Nemesis · Rehearsal Night');
  expect(plan, 'the development harness must seed its operations rehearsal').toBeTruthy();
  const planId = plan!.id;
  const initial = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
  const planner = await query<{
    divisions: { division: string; pools: { members: unknown[] }[] }[];
  }>(page.request, 'admin.eventPlanner.plan', { planId });
  const pools = planner.divisions.flatMap((division) => division.pools);
  expect(new Set(pools.map((pool) => pool.members.length)).size).toBeGreaterThan(1);
  expect(initial.matches).toHaveLength(
    pools.reduce((sum, pool) => sum + (pool.members.length * (pool.members.length - 1)) / 2, 0),
  );
  const completedPoolSize = planner.divisions.find((division) => division.division === 'lower')!
    .pools[0]!.members.length;
  expect(initial.matches.filter((match) => match.status === 'complete')).toHaveLength(
    (completedPoolSize * (completedPoolSize - 1)) / 2,
  );
  const playing = initial.matches.find((match) => match.status === 'playing')!;
  const stage = initial.stations.find((station) => station.name === 'Stage')!;

  const toContext = await browser.newContext({ baseURL });
  const playerContext = await browser.newContext({ baseURL });
  try {
    await signIn(toContext.request, 'organiser@smashclub.dev');
    const toPage = await toContext.newPage();
    await toPage.goto(`/operate/${planId}`);
    await chooseOption(
      toPage
        .getByRole('tabpanel', { name: 'Run matches' })
        .getByRole('combobox', { name: 'View', exact: true }),
      'all',
    );
    await expect(toPage.getByRole('heading', { name: plan!.name })).toBeVisible();
    await expect(toPage.getByRole('heading', { name: 'Event access' })).toHaveCount(0);
    const forbidden = await mutate(toContext.request, 'eventOps.settings', {
      planId,
      published: false,
      playerReports: false,
    });
    expect(forbidden.status()).toBe(403);

    const ready = initial.matches.find(
      (match) => match.status === 'ready' && match.division === 'lower',
    )!;
    const conflict = await mutate(toContext.request, 'eventOps.updateMatch', {
      matchId: ready.id,
      expectedRevision: ready.revision,
      status: 'playing',
      stationId: stage.id,
    });
    expect(conflict.status()).toBe(409);
    expect(
      (await query<Snapshot>(page.request, 'eventOps.snapshot', { planId })).matches.find(
        (match) => match.id === ready.id,
      )!.status,
    ).toBe('ready');

    await page.goto(`/admin/event-operations?plan=${planId}`);
    await chooseOption(
      page
        .getByRole('tabpanel', { name: 'Run matches' })
        .getByRole('combobox', { name: 'View', exact: true }),
      'all',
    );
    const scoreCard = matchCard(page, ready.id);
    await scoreCard.getByRole('button', { name: 'Finish match', exact: true }).click();
    await scoreCard.locator('input[type="number"]').nth(0).fill('2');
    await scoreCard.locator('input[type="number"]').nth(1).fill('1');
    await scoreCard.getByRole('button', { name: 'Confirm result', exact: true }).click();
    await expect(
      page.getByRole('status').filter({ hasText: /^Score recorded locally$/ }),
    ).toBeVisible();
    expect(
      (await query<Snapshot>(page.request, 'eventOps.snapshot', { planId })).matches.find(
        (match) => match.id === ready.id,
      )!.status,
    ).toBe('complete');

    await signIn(playerContext.request, 'rehearsal-player@smashclub.dev');
    const playerPage = await playerContext.newPage();
    await playerPage.goto(`/play/${planId}`);
    await expect(playerPage.getByLabel('Find your matches')).toHaveAttribute(
      'data-value',
      playing.player1Id,
    );
    await expect(
      playerPage.locator('#my-matches').getByRole('button', { name: 'Report score' }),
    ).toBeVisible();
    await playerPage.getByRole('tab', { name: 'Matches', exact: true }).click();
    const playerCard = matchCard(playerPage, playing.id);
    await chooseScore(playerCard, 0, '2–0');
    await playerCard.getByRole('button', { name: 'Confirm result' }).click();
    await expect(playerCard.getByRole('status')).toHaveText(
      'Your report: 2 – 0 · Confirmed result',
    );
    const recorded = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
    expect(recorded.matches.find((m) => m.id === playing.id)).toMatchObject({
      status: 'complete',
      score1: 2,
      score2: 0,
    });
    await expect(playerCard).toContainText('Confirmed result: 2');

    await page.getByRole('tab', { name: 'Broadcast', exact: true }).press('Enter');
    await expect(page.getByRole('heading', { name: 'Prizes', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Post announcement' })).toHaveCount(0);
    await page.goto(`/live/${planId}`);
    await expect(page.getByRole('heading', { name: plan!.name })).toBeVisible();
    await expect(page.locator('.app-nav')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Smash Club', exact: true })).toHaveAttribute(
      'href',
      '/',
    );
    await expect(page.locator('.event-announcements')).toHaveCount(0);
    await page.getByRole('tab', { name: 'Results', exact: true }).press('Enter');
    await expect(page.getByRole('heading', { name: 'Confirmed pool standings' })).toBeVisible();
    const downloadPromise = page.waitForEvent('download');
    await page
      .getByRole('button', { name: /Download SVG/ })
      .first()
      .click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('smash-club-results.svg');
    await download.saveAs(testInfo.outputPath('pool-results.svg'));
    await page.screenshot({ path: testInfo.outputPath('live-board.png'), fullPage: true });

    await page.goto(`/overlay/${planId}?presentation=gameplay`);
    await expect(page.locator('.event-capture')).toBeVisible();
    const geometry = await page.locator('.event-capture').evaluate((element) => {
      const box = element.getBoundingClientRect();
      return {
        width: box.width / innerWidth,
        height: box.height / innerHeight,
        aspect: box.width / box.height,
        right: box.right,
        bottom: box.bottom,
        viewportWidth: innerWidth,
        viewportHeight: innerHeight,
        background: getComputedStyle(element).backgroundColor,
        documentBackground: getComputedStyle(document.documentElement).backgroundColor,
      };
    });
    expect(geometry.aspect).toBeCloseTo(16 / 9, 2);
    expect(geometry.right).toBeLessThanOrEqual(geometry.viewportWidth);
    expect(geometry.bottom).toBeLessThanOrEqual(geometry.viewportHeight);
    expect(geometry.width).toBeGreaterThan(0.65);
    expect(geometry.background).toBe('rgba(0, 0, 0, 0)');
    expect(geometry.documentBackground).toBe('rgba(0, 0, 0, 0)');
    await page.screenshot({ path: testInfo.outputPath('obs-overlay.png'), omitBackground: true });
  } finally {
    await toContext.close();
    await playerContext.close();
  }
});

type Report = {
  id: string;
  matchId: string;
  status: string;
  requestId: string;
  expectedRevision: number;
};
async function mutateData<T>(
  request: APIRequestContext,
  procedure: string,
  data: object,
): Promise<T> {
  const response = await mutate(request, procedure, data);
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).result.data as T;
}
/** Copy only the seeded roster; every regression owns fresh matches and reports. */
async function freshOperations(request: APIRequestContext, suffix: string) {
  const plans = await query<{ id: string; name: string }[]>(request, 'admin.eventPlanner.plans');
  const source = plans.find((plan) => plan.name === 'Nemesis · Rehearsal Night')!;
  expect(source).toBeTruthy();
  const sourcePlan = await query<{
    entries: { playerId: string; playerName: string; companyId: string | null }[];
  }>(request, 'admin.eventPlanner.plan', { planId: source.id });
  const created = await mutateData<{ planId: string }>(request, 'admin.eventPlanner.createPlan', {
    name: `Operations regression · ${suffix} · ${Date.now()}`,
    eventDate: new Date().toISOString(),
    upperTargetSize: 9,
    rows: sourcePlan.entries.map((entry, index) => ({
      lineNumber: index + 1,
      rawInput: entry.playerName,
      cleanedName: entry.playerName,
      playerId: entry.playerId,
      companyId: entry.companyId ?? null,
      resolutionMethod: 'manual',
      divisionPreference: 'auto',
    })),
  });
  for (const procedure of [
    'admin.eventPlanner.freezeRoster',
    'admin.eventPlanner.generatePools',
    'eventOps.prepare',
  ]) {
    await mutateData(request, procedure, created);
  }
  await mutateData(request, 'eventOps.softLockPools', { ...created, confirm: true });
  await mutateData(request, 'eventOps.saveStation', { ...created, name: 'Desk station' });
  await mutateData(request, 'eventOps.settings', {
    ...created,
    published: true,
    playerReports: true,
  });
  return { ...created, snapshot: await query<Snapshot>(request, 'eventOps.snapshot', created) };
}

test('player score draft survives a station dispatch without changing its score revision', async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page.request, 'admin@smashclub.dev');
  const { planId, snapshot } = await freshOperations(page.request, 'stale draft');
  const playerContext = await browser.newContext({ baseURL });
  try {
    await signIn(playerContext.request, 'rehearsal-player@smashclub.dev');
    const claims = await query<{ playerId: string; status: string }[]>(
      playerContext.request,
      'me.claims',
    );
    const playerId = claims.find((claim) => claim.status === 'approved')!.playerId;
    const match = snapshot.matches.find((match) =>
      [match.player1Id, match.player2Id].includes(playerId),
    )!;
    const playerPage = await playerContext.newPage();
    await playerPage.goto(`/play/${planId}`);
    await expect(playerPage.getByLabel('Find your matches')).toHaveAttribute(
      'data-value',
      playerId,
    );
    await playerPage.getByRole('tab', { name: 'Matches', exact: true }).click();
    const card = matchCard(playerPage, match.id);
    await chooseScore(card, 0, '2–1');
    const submit = card.getByRole('button', { name: 'Confirm result' });
    await expect(submit).toBeEnabled();
    await mutateData(page.request, 'eventOps.updateMatch', {
      matchId: match.id,
      expectedRevision: match.revision,
      status: 'playing',
    });
    await expect(card).toContainText('Playing');
    await expect(card.getByRole('button', { name: 'Reload match', exact: true })).toHaveCount(0);
    await expect(submit).toBeEnabled();
    expect(
      await query<Report[]>(playerContext.request, 'eventOps.myReports', { planId }),
    ).toHaveLength(0);
    await expect(card.getByRole('button', { name: '2–1', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await submit.click();
    await expect(card.getByRole('status')).toHaveText('Your report: 2 – 1 · Confirmed result');
    const reports = await query<Report[]>(playerContext.request, 'eventOps.myReports', { planId });
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      matchId: match.id,
      status: 'approved',
      expectedRevision: match.revision,
    });
  } finally {
    await playerContext.close();
  }
});

test('a recorded player score cannot be resubmitted', async ({ page, browser, baseURL }) => {
  await signIn(page.request, 'admin@smashclub.dev');
  const { planId, snapshot } = await freshOperations(page.request, 'rejected report');
  const playerContext = await browser.newContext({ baseURL });
  try {
    await signIn(playerContext.request, 'rehearsal-player@smashclub.dev');
    const claims = await query<{ playerId: string; status: string }[]>(
      playerContext.request,
      'me.claims',
    );
    const playerId = claims.find((claim) => claim.status === 'approved')!.playerId;
    const match = snapshot.matches.find((match) =>
      [match.player1Id, match.player2Id].includes(playerId),
    )!;
    const playerPage = await playerContext.newPage();
    await playerPage.goto(`/play/${planId}`);
    await expect(playerPage.getByLabel('Find your matches')).toHaveAttribute(
      'data-value',
      playerId,
    );
    await playerPage.getByRole('tab', { name: 'Matches', exact: true }).click();
    const card = matchCard(playerPage, match.id);
    await chooseScore(card, 0, '2–1');
    await card.getByRole('button', { name: 'Confirm result' }).click();
    await expect(card.getByRole('status')).toHaveText('Your report: 2 – 1 · Confirmed result');
    const [first] = await query<Report[]>(playerContext.request, 'eventOps.myReports', { planId });
    expect(first!.status).toBe('approved');
    await expect(card.getByRole('button', { name: /new report|different score/i })).toHaveCount(0);
    const result = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
    expect(result.matches.find((m) => m.id === match.id)).toMatchObject({
      status: 'complete',
      score1: 2,
      score2: 1,
    });
  } finally {
    await playerContext.close();
  }
});

test('assigned TO can score on a 390px phone without horizontal overflow', async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  await signIn(page.request, 'admin@smashclub.dev');
  const { planId, snapshot } = await freshOperations(page.request, 'mobile scoring');
  const toContext = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    await signIn(toContext.request, 'organiser@smashclub.dev');
    const sessionResponse = await toContext.request.get('/api/auth/get-session');
    expect(sessionResponse.ok()).toBe(true);
    const session = (await sessionResponse.json()) as { user: { id: string } };
    await mutateData(page.request, 'eventOps.assignTo', { planId, userId: session.user.id });
    const toPage = await toContext.newPage();
    await toPage.goto(`/operate/${planId}`);
    await chooseOption(
      toPage
        .getByRole('tabpanel', { name: 'Run matches' })
        .getByRole('combobox', { name: 'View', exact: true }),
      'all',
    );
    const match = snapshot.matches[0]!;
    const card = matchCard(toPage, match.id);
    await card.getByRole('button', { name: 'Finish match', exact: true }).click();
    await card.locator('input[type="number"]').nth(0).fill('2');
    await card.locator('input[type="number"]').nth(1).fill('0');
    await expect
      .poll(() => toPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      .toBe(true);
    await card.scrollIntoViewIfNeeded();
    await toPage.screenshot({ path: testInfo.outputPath('mobile-to-score-entry.png') });
    await card.getByRole('button', { name: 'Confirm result', exact: true }).click();
    await expect(
      toPage.getByRole('status').filter({ hasText: /^Score recorded locally$/ }),
    ).toBeVisible();
    expect(
      (await query<Snapshot>(page.request, 'eventOps.snapshot', { planId })).matches.find(
        (current) => current.id === match.id,
      )!.status,
    ).toBe('complete');
    await expect
      .poll(() => toPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      .toBe(true);
  } finally {
    await toContext.close();
  }
});
