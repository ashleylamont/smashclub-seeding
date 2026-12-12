import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { chooseOption, matchCard } from '../test-support/controls';
import type { trpc } from '../src/lib/trpc';

type DispatchDesk = Awaited<ReturnType<typeof trpc.eventOps.live.dispatchDesk.query>>;

type Match = {
  id: string;
  label: string;
  player1Id: string;
  player2Id: string;
  player1Name: string;
  player2Name: string;
  status: string;
  division: 'upper' | 'lower';
  poolIndex: number | null;
  started: boolean;
  called: boolean;
  callLocation: string | null;
  stationId: string | null;
  revision: number;
};
type Overview = {
  plan: { drawPaused: boolean };
  matches: Match[];
  stations: { id: string; name: string }[];
  settings: { resourceRevision: number };
  sharedDispatch: { active: number; capacity: number } | null;
};
async function signIn(request: APIRequestContext) {
  const response = await request.post('/api/auth/sign-in/email', {
    data: { email: 'admin@smashclub.dev', password: 'devpassword123' },
  });
  expect(response.ok(), await response.text()).toBe(true);
}
async function query<T>(request: APIRequestContext, procedure: string, input = {}): Promise<T> {
  const response = await request.get(`/api/trpc/${procedure}`, {
    params: { input: JSON.stringify(input) },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).result.data;
}
async function mutate<T>(request: APIRequestContext, procedure: string, data: object): Promise<T> {
  const response = await request.post(`/api/trpc/${procedure}`, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).result.data;
}
async function night(page: Page, name: string, named = true, stationName = 'Main stage') {
  await signIn(page.request);
  const plans = await query<{ id: string; name: string }[]>(
    page.request,
    'admin.eventPlanner.plans',
  );
  const source = plans.find((p) => p.name === 'Nemesis · Rehearsal Night')!;
  const roster = await query<{ entries: { playerId: string; playerName: string }[] }>(
    page.request,
    'admin.eventPlanner.plan',
    { planId: source.id },
  );
  const { planId } = await mutate<{ planId: string }>(
    page.request,
    'admin.eventPlanner.createPlan',
    {
      name,
      bracketMode: 'native',
      eventDate: '2026-10-31T09:00:00Z',
      upperTargetSize: 4,
      rows: roster.entries.slice(0, 8).map((e, index) => ({
        lineNumber: index + 1,
        rawInput: e.playerName,
        cleanedName: e.playerName,
        playerId: e.playerId,
        companyId: null,
        resolutionMethod: 'manual',
        divisionPreference: 'auto',
      })),
    },
  );
  for (const procedure of [
    'admin.eventPlanner.freezeRoster',
    'admin.eventPlanner.generatePools',
    'eventOps.prepare',
  ])
    await mutate(page.request, procedure, { planId });
  await mutate(page.request, 'eventOps.softLockPools', { planId, confirm: true });
  await mutate(page.request, 'eventOps.settings', { planId, published: true, playerReports: true });
  if (named) await mutate(page.request, 'eventOps.saveStation', { planId, name: stationName });
  await page.goto(`/operate/${planId}`);
  const desk = page.getByRole('region', { name: 'TO match queue' });
  await page.getByRole('tab', { name: 'Event setup', exact: true }).press('Enter');
  const setup = page.getByRole('tabpanel', { name: 'Event setup' });
  await expect(
    setup.getByRole('heading', { name: 'Use a flexible shared match queue' }),
  ).toBeVisible();
  if (named) await setup.getByRole('checkbox', { name: stationName, exact: true }).check();
  // Selecting a separately reserved station must not double-count it in the
  // untouched default ordinary count.
  await expect(setup.getByRole('spinbutton', { name: 'Ordinary concurrent matches' })).toHaveValue(
    '0',
  );
  await setup.getByRole('spinbutton', { name: 'Ordinary concurrent matches' }).fill('1');
  await setup.getByRole('button', { name: 'Enable shared match queue' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(setup.getByRole('button', { name: 'Save capacity' })).toBeVisible();
  await page.getByRole('tab', { name: 'Run matches', exact: true }).press('Enter');
  await expect(desk.getByRole('heading', { name: 'Shared setups', exact: true })).toBeVisible();
  return { planId, desk };
}

test('shared queue: manual order, independent Main stage, capacity reduction and public calls', async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  const { planId, desk } = await night(page, 'Shared dispatch desktop');
  const ids = await desk
    .locator('.dispatch-list [data-match-id]')
    .evaluateAll((rows) => rows.map((r) => r.getAttribute('data-match-id')!));
  const second = desk.locator(`[data-match-id="${ids[1]}"]`);
  await second.getByRole('button', { name: 'Call options' }).click();
  await second.getByRole('button', { name: 'Move up', exact: true }).click();
  await expect(desk.locator('.dispatch-list [data-match-id]').first()).toHaveAttribute(
    'data-match-id',
    ids[1]!,
  );
  await second.getByRole('textbox', { name: 'Call location (optional)' }).fill('Window setup');
  await second.getByRole('button', { name: 'Call match' }).click();
  await expect(desk.getByText('1 / 1 in use', { exact: true })).toBeVisible();
  const overview = await query<Overview>(page.request, 'eventOps.overview', { planId });
  const called = overview.matches.find((m) => m.id === ids[1])!;
  expect(called).toMatchObject({
    status: 'playing',
    started: false,
    called: true,
    callLocation: 'Window setup',
    stationId: null,
  });
  const separate = overview.matches.find(
    (m) =>
      m.status === 'ready' &&
      ![called.player1Id, called.player2Id].includes(m.player1Id) &&
      ![called.player1Id, called.player2Id].includes(m.player2Id),
  )!;
  const stageRow = desk.locator(`[data-match-id="${separate.id}"]`);
  await stageRow.getByRole('button', { name: 'Call options' }).click();
  await chooseOption(
    stageRow.getByRole('combobox', { name: 'Named station', exact: true }),
    overview.stations[0]!.id,
  );
  await stageRow.getByRole('button', { name: 'Start named station' }).click();
  await expect(desk.getByText('1 / 1 in use', { exact: true })).toBeVisible();
  await expect
    .poll(
      async () =>
        (await query<Overview>(page.request, 'eventOps.overview', { planId })).matches.find(
          (m) => m.id === separate.id,
        )!.started,
    )
    .toBe(true);
  // Clean settings follow routine resource changes; they do not become a
  // permanently stale form after each call.
  await desk.getByRole('button', { name: 'Capacity and named stations', exact: true }).click();
  const setup = page.getByRole('tabpanel', { name: 'Event setup' });
  await expect(setup.getByRole('button', { name: 'Save capacity' })).toBeEnabled();
  await setup.getByRole('spinbutton', { name: 'Ordinary concurrent matches' }).fill('0');
  await setup.getByRole('button', { name: 'Save capacity' }).click();
  await expect(setup.getByText(/above the new cap/)).toBeVisible();
  await page.getByRole('tab', { name: 'Run matches', exact: true }).press('Enter');
  expect(
    (await query<Overview>(page.request, 'eventOps.overview', { planId })).matches.filter(
      (m) => m.status === 'playing',
    ),
  ).toHaveLength(2);
  const publicContext = await browser.newContext({ baseURL });
  try {
    const board = await publicContext.newPage();
    await board.goto(`/play/${planId}`);
    const calls = board.getByRole('region', { name: 'Match calls' });
    await expect(calls.getByText('Playing now · Window setup', { exact: true })).toBeVisible();
    await board.getByRole('tab', { name: 'Matches', exact: true }).click();
    const personal = matchCard(board, called.id);
    await expect(personal.locator('.ops-match-meta')).toContainText('Playing now');
    await expect(personal.locator('.ops-match-meta')).toContainText('Window setup');
    await expect(personal.locator('.ops-match-meta')).not.toContainText('Called');
    await board.getByRole('tab', { name: 'Pools', exact: true }).click();
    const rounds = board.locator('.pool-flow-rounds');
    const poolLetter = String.fromCharCode(65 + called.poolIndex!);
    await rounds
      .getByRole('button', {
        name: new RegExp(`${called.division} Pool ${poolLetter}.*rounds`, 'i'),
      })
      .press('Enter');
    const pairing = rounds
      .getByRole('listitem')
      .filter({ hasText: `${called.player1Name} vs ${called.player2Name}` });
    await expect(pairing.getByText('Playing now', { exact: true })).toBeVisible();

    await expect(board.getByRole('button', { name: 'Move up', exact: true })).toHaveCount(0);
    await expect(board.getByRole('button', { name: /Snooze/ })).toHaveCount(0);
    const response = await publicContext.request.get('/api/trpc/eventOps.live.dispatchDesk', {
      params: { input: JSON.stringify({ planId }) },
    });
    expect(response.status()).toBe(401);
  } finally {
    await publicContext.close();
  }
  const active = desk.locator(`[data-match-id="${called.id}"]`);
  await active.getByRole('button', { name: 'Return untaken call' }).click();
  await expect(desk.getByText('0 / 0 in use', { exact: true })).toBeVisible();
  expect(
    (await query<Overview>(page.request, 'eventOps.overview', { planId })).matches.find(
      (m) => m.id === called.id,
    )!.started,
  ).toBe(false);
  await page.getByRole('tab', { name: 'Event setup', exact: true }).press('Enter');
  await setup.getByRole('spinbutton', { name: 'Ordinary concurrent matches' }).fill('1');
  await setup.getByRole('button', { name: 'Save capacity' }).click();
  await page.getByRole('tab', { name: 'Run matches', exact: true }).press('Enter');
  await expect(desk.locator('.dispatch-list [data-match-id]').first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath('shared-dispatch-desktop.png'),
    fullPage: true,
  });
  await testInfo.attach('shared-dispatch-desktop', {
    path: testInfo.outputPath('shared-dispatch-desktop.png'),
    contentType: 'image/png',
  });
});

test('shared queue on a phone: snooze/return, focused scoring, and accessible controls', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { planId, desk } = await night(page, 'Shared dispatch phone');
  const initial = await query<Overview>(page.request, 'eventOps.overview', { planId });
  const target = initial.matches.find((m) => m.status === 'ready')!;
  await desk.getByRole('button', { name: 'Player availability and pool holds' }).click();
  await desk.getByRole('button', { name: `Snooze ${target.player1Name}`, exact: true }).click();
  await expect(desk.locator(`.dispatch-list [data-match-id="${target.id}"]`)).toHaveCount(0);
  await chooseOption(desk.getByRole('combobox', { name: 'Queue view', exact: true }), 'waiting');
  await expect(
    desk
      .locator(`[data-match-id="${target.id}"]`)
      .getByText('An entrant or team member is unavailable.', { exact: true }),
  ).toBeVisible();
  await desk.getByRole('button', { name: `Return ${target.player1Name}`, exact: true }).click();
  await chooseOption(desk.getByRole('combobox', { name: 'Queue view', exact: true }), 'ready');
  const row = desk.locator(`[data-match-id="${target.id}"]`);
  await row.getByRole('button', { name: 'Call match' }).click();
  const snooze = page.getByRole('button', { name: `Snooze ${target.player1Name}`, exact: true });
  const availability = desk.locator('.dispatch-availability .dispatch-row').filter({ has: snooze });
  await expect(snooze).toBeDisabled();
  await expect(
    availability.getByText('Return the untaken call before changing availability.'),
  ).toBeVisible();
  await availability.getByRole('button', { name: /^Open call for / }).press('Enter');
  const returnCall = row.getByRole('button', { name: 'Return untaken call', exact: true });
  await expect(returnCall).toBeFocused();
  await returnCall.press('Enter');
  await expect(snooze).toBeEnabled();
  await expect(desk.locator('.dispatch-confirmation')).toHaveCount(0);
  expect(
    (await query<Overview>(page.request, 'eventOps.overview', { planId })).matches.find(
      (match) => match.id === target.id,
    ),
  ).toMatchObject({
    status: 'ready',
    started: false,
    called: false,
    player1Id: target.player1Id,
    player2Id: target.player2Id,
  });
  await snooze.press('Enter');
  await expect(desk.locator(`.dispatch-list [data-match-id="${target.id}"]`)).toHaveCount(0);
  await desk
    .getByRole('button', { name: `Return ${target.player1Name}`, exact: true })
    .press('Enter');
  await row.getByRole('button', { name: 'Call options' }).click();
  await row.getByRole('textbox', { name: 'Call location (optional)' }).fill('Window setup');
  await row.getByRole('button', { name: 'Call match' }).click();
  // Call options also contains Enter score while the dispatch is in flight.
  const active = desk.locator(`.dispatch-playing [data-match-id="${target.id}"]`);
  await expect(active).toContainText('Window setup');
  await expect(active.getByRole('button', { name: 'Enter score', exact: true })).toBeEnabled();
  await expect(row.getByRole('button', { name: 'Mark playing' })).toHaveCount(0);
  const called = (
    await query<Overview>(page.request, 'eventOps.overview', { planId })
  ).matches.find((match) => match.id === target.id);
  expect(called).toMatchObject({
    status: 'playing',
    started: false,
    called: true,
    callLocation: 'Window setup',
  });
  const playersTab = page.getByRole('tab', { name: 'Players', exact: true });
  const finder = page.getByRole('region', { name: 'Find a player', exact: true });
  await playersTab.press('Enter');
  await finder.getByLabel('Player name', { exact: true }).fill(target.player1Name);
  const entrant = finder.locator('.to-player-result').filter({
    has: page.getByText(target.player1Name, { exact: true }),
  });
  await expect(entrant).toContainText(' · Playing now');
  await entrant.press('Enter');
  const current = finder.locator('.to-player-call');
  await expect(current).toContainText('Playing now · Window setup');
  await expect(current).toContainText(`${target.player1Name} vs ${target.player2Name}`);
  await finder
    .getByRole('button', { name: /^Remaining matches and waiting reasons/ })
    .press('Enter');
  const disclosure = finder.locator(
    `.to-player-matches li[data-finder-match-id=${JSON.stringify(target.id)}]`,
  );
  await expect(disclosure).toContainText('Playing now');
  await current.getByRole('button', { name: 'Open current match' }).press('Enter');
  await expect(page.locator('#match-desk')).toBeFocused();
  const card = matchCard(page, target.id);
  await expect(card).toBeVisible();
  const tabBottom = await page
    .locator('.ops-workspace-nav')
    .evaluate((element) => element.getBoundingClientRect().bottom);
  await expect(card).toBeInViewport();
  await expect.poll(async () => (await card.boundingBox())!.y).toBeGreaterThanOrEqual(tabBottom);
  await expect(card.getByRole('combobox', { name: /^Station for/ })).toHaveCount(0);
  await expect(card.getByText('Call location · Window setup', { exact: true })).toBeVisible();
  await expect(
    card.getByRole('button', { name: 'Return untaken call', exact: true }),
  ).toBeEnabled();
  await expect(card.getByRole('button', { name: 'Finish match', exact: true })).toBeEnabled();
  await expect(card.getByRole('button', { name: 'Mark playing' })).toHaveCount(0);
  await expect(card.getByText('Match in progress', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Update live score' }).press('Enter');
  await card.getByRole('spinbutton').first().fill('1');
  await card.getByRole('button', { name: 'Save live score' }).press('Enter');
  await expect(card.getByText('Live game score · match still in progress')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Release capacity' })).toBeEnabled();
  await expect(active).toContainText('Live 1–0');
  await playersTab.press('Enter');
  await expect(current).toContainText('Playing now · Window setup');
  await expect(disclosure).toContainText('Playing now');
  await expect(current).toContainText(`${target.player1Name} 1 – 0 ${target.player2Name}`);
  await current.getByRole('button', { name: 'Open current match' }).press('Enter');
  await expect(page.locator('#match-desk')).toBeFocused();
  const beforeShortcut = await query<Overview>(page.request, 'eventOps.overview', { planId });
  const release = row.getByRole('button', { name: 'Release capacity' });
  await release.press('Enter');
  const cancel = page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' });
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Control+Shift+F9');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(release).toBeFocused();
  await page.keyboard.press('Control+Shift+F7');
  const search = desk.getByRole('textbox', { name: 'Find a pairing' });
  await expect(search).toBeFocused();
  await search.fill(target.player1Name);
  const queueHeading = desk.getByRole('heading', { name: 'Pairings', exact: true });
  await queueHeading.focus();
  await page.keyboard.press('Control+Shift+F8');
  const form = card.getByRole('form', { name: 'Confirm the final result and finish this match' });
  await expect(form).toBeFocused();
  await form.getByRole('spinbutton').nth(0).fill('2');
  await form.getByRole('spinbutton').nth(1).fill('0');
  await form.focus();
  await page.keyboard.press('Control+Shift+F9');
  await expect(queueHeading).toBeFocused();
  await expect(search).toHaveValue(target.player1Name);
  await page.keyboard.press('Control+Shift+F8');
  await expect(form).toBeFocused();
  await expect(form.getByRole('spinbutton').nth(0)).toHaveValue('2');
  await expect(form.getByRole('spinbutton').nth(1)).toHaveValue('0');
  const afterShortcut = await query<Overview>(page.request, 'eventOps.overview', { planId });
  expect(afterShortcut.matches).toEqual(beforeShortcut.matches);
  expect(afterShortcut.settings.resourceRevision).toBe(beforeShortcut.settings.resourceRevision);
  await form.getByRole('button', { name: 'Confirm result', exact: true }).click();
  await search.fill('');
  await expect(desk.getByText('0 / 1 in use', { exact: true })).toBeVisible();
  await expect(desk.locator('.dispatch-confirmation')).toHaveCount(0);
  expect(
    (await query<Overview>(page.request, 'eventOps.overview', { planId })).matches.find(
      (m) => m.id === target.id,
    )!.status,
  ).toBe('complete');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  const accessibility = await new AxeBuilder({ page })
    .include('.dispatch-desk')
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  expect(accessibility.violations).toEqual([]);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: testInfo.outputPath('shared-dispatch-phone.png') });
  await page.screenshot({
    path: testInfo.outputPath('shared-dispatch-phone-full.png'),
    fullPage: true,
  });
  await desk
    .locator('.dispatch-list article')
    .first()
    .evaluate((element) => {
      const nav = document.querySelector('.app-nav')!.getBoundingClientRect().height;
      const tabs = document.querySelector('.ops-workspace-nav')!.getBoundingClientRect().height;
      window.scrollTo({
        top: window.scrollY + element.getBoundingClientRect().top - nav - tabs - 16,
        behavior: 'instant',
      });
    });
  await page.screenshot({ path: testInfo.outputPath('shared-dispatch-phone-ready.png') });

  await testInfo.attach('shared-dispatch-phone', {
    path: testInfo.outputPath('shared-dispatch-phone.png'),
    contentType: 'image/png',
  });
});

test('ordinary call survives a station rename between the click and command', async ({ page }) => {
  const { planId, desk } = await night(page, 'Ordinary call with concurrent rename');
  const { stations } = await query<Overview>(page.request, 'eventOps.overview', { planId });
  await page.route(
    (url) => url.pathname === '/api/trpc/eventOps.live.command',
    async (route) => {
      const { command } = route.request().postDataJSON()[0];
      expect(command).toMatchObject({
        kind: 'dispatch',
        stationId: null,
        callOnly: true,
        expectedOrdinaryCapacity: 1,
        expectedResourceRevision: expect.any(Number),
      });
      await mutate(page.request, 'eventOps.saveStation', {
        planId,
        id: stations[0]!.id,
        name: 'Broadcast station',
        expectedResourceRevision: command.expectedResourceRevision,
      });
      await route.continue();
    },
    { times: 1 },
  );
  const row = desk.locator('.dispatch-list [data-match-id]').first();
  const matchId = await row.getAttribute('data-match-id');
  await row.getByRole('button', { name: 'Call match' }).press('Enter');
  await expect(desk.getByText('1 / 1 in use', { exact: true })).toBeVisible();
  const current = await query<Overview>(page.request, 'eventOps.overview', { planId });
  expect(current.stations).toContainEqual(expect.objectContaining({ name: 'Broadcast station' }));
  expect(current.matches.find((match) => match.id === matchId)).toMatchObject({
    status: 'playing',
    started: false,
    stationId: null,
  });
});

test('ordinary-only setup does not require named stations', async ({ page }) => {
  const { desk } = await night(page, 'Ordinary-only shared dispatch', false);
  // Other workspace tabs retain hidden no-station choices; the attention
  // panel must not flag a missing setup when ordinary capacity exists.
  const attention = page.locator('.ops-attention');
  await expect(attention.getByText('No stations configured', { exact: true })).toHaveCount(0);
  await expect(attention.getByText('No match capacity configured', { exact: true })).toHaveCount(0);
  await expect(desk.getByRole('combobox', { name: 'Named station', exact: true })).toHaveCount(0);
  await desk.getByRole('button', { name: 'Call match', exact: true }).first().click();
  await expect(desk.getByText('1 / 1 in use', { exact: true })).toBeVisible();
});

test('an unavailable named station rejects calls and returns with the same identity and result history', async ({
  page,
}, testInfo) => {
  const { planId, desk } = await night(page, 'Named station availability');
  const load = () => query<DispatchDesk>(page.request, 'eventOps.live.dispatchDesk', { planId });
  const initial = await load();
  const station = initial.stations.find((item) => item.name === 'Main stage')!;
  const first = initial.queue.find((row) => row.eligibleStationIds.includes(station.id))!;
  const row = desk.locator(`.dispatch-list [data-match-id="${first.matchId}"]`);
  await row.getByRole('button', { name: 'Call options' }).click();
  await chooseOption(row.getByRole('combobox', { name: 'Named station', exact: true }), station.id);
  await row.getByRole('button', { name: 'Start named station' }).click();
  await desk.getByRole('button', { name: 'Capacity and named stations', exact: true }).click();
  const setup = page.getByRole('tabpanel', { name: 'Event setup' });
  const disable = setup.getByRole('button', { name: 'Disable Main stage', exact: true });
  await expect(disable).toBeDisabled();
  await expect(disable).toHaveAccessibleDescription(/Finish or release the active match/);
  await expect(
    setup.getByText('Finish or release the active match before disabling this station.', {
      exact: false,
    }),
  ).toBeVisible();
  const resourceCommand = (current: DispatchDesk, enabled: boolean) => ({
    kind: 'resources',
    capacity: current.capacity,
    expectedResourceRevision: current.resourceRevision,
    stations: current.stations.map((item) => ({
      id: item.id,
      name: item.name,
      enabled: item.id === station.id ? enabled : item.enabled,
      revision: item.revision,
    })),
  });
  const reject = async (input: object, message: RegExp) => {
    const response = await page.request.post('/api/trpc/eventOps.live.command', {
      data: { planId, requestId: crypto.randomUUID(), command: input },
    });
    expect(response.ok()).toBe(false);
    expect((await response.json()).error.message).toMatch(message);
  };
  const playing = await load();
  await reject(resourceCommand(playing, false), /station is still in use/i);
  await reject(
    {
      kind: 'station',
      id: station.id,
      name: null,
      expectedResourceRevision: playing.resourceRevision,
    },
    /still in use/i,
  );
  expect((await load()).stations.find((item) => item.id === station.id)).toMatchObject({
    enabled: true,
    currentMatchId: first.matchId,
  });
  const beforeScore = await query<Overview>(page.request, 'eventOps.overview', { planId });
  const firstMatch = beforeScore.matches.find((match) => match.id === first.matchId)!;
  await mutate(page.request, 'eventOps.reportScore', {
    matchId: firstMatch.id,
    expectedRevision: firstMatch.revision,
    requestId: crypto.randomUUID(),
    score1: 2,
    score2: 0,
    outcome: 'played',
  });
  await expect(disable).toBeEnabled();
  await disable.click();
  await expect(setup.getByRole('button', { name: 'Enable Main stage', exact: true })).toBeEnabled();
  const unavailable = await load();
  expect(unavailable.capacity).toBe(initial.capacity);
  expect(unavailable.active).toBe(0);
  expect(unavailable.stations).toHaveLength(initial.stations.length);
  expect(unavailable.stations.find((item) => item.id === station.id)).toMatchObject({
    name: station.name,
    enabled: false,
    reserved: true,
    currentMatchId: null,
  });
  expect(unavailable.queue.every((item) => !item.eligibleStationIds.includes(station.id))).toBe(
    true,
  );
  const target = unavailable.queue.find((item) => item.canDispatchOrdinary)!;
  const targetMatch = (
    await query<Overview>(page.request, 'eventOps.overview', { planId })
  ).matches.find((match) => match.id === target.matchId)!;
  await reject(
    {
      kind: 'dispatch',
      matchId: target.matchId,
      stationId: station.id,
      expectedRevision: targetMatch.revision,
      expectedResourceRevision: unavailable.resourceRevision,
      callOnly: false,
    },
    /station.*unavailable/i,
  );
  await page.getByRole('tab', { name: 'Run matches', exact: true }).press('Enter');
  const blockedRow = desk.locator(`.dispatch-list [data-match-id="${target.matchId}"]`);
  await expect(blockedRow.getByRole('button', { name: 'Call match' })).toBeEnabled();
  await blockedRow.getByRole('button', { name: 'Call options' }).click();
  await blockedRow.getByRole('combobox', { name: 'Named station', exact: true }).click();
  await expect(
    page.getByRole('option', { name: 'Main stage · unavailable', exact: true }),
  ).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await expect(blockedRow.getByRole('button', { name: 'Start named station' })).toBeDisabled();
  const publicUnavailable = await query<Overview>(page.request, 'eventOps.snapshot', { planId });
  expect(publicUnavailable.stations.some((item) => item.id === station.id)).toBe(false);
  expect(publicUnavailable.matches.find((match) => match.id === firstMatch.id)).toMatchObject({
    status: 'complete',
    stationId: null,
    score1: 2,
    score2: 0,
    revision: firstMatch.revision + 1,
  });
  await page.getByRole('tab', { name: 'Event setup', exact: true }).press('Enter');
  await setup.getByRole('button', { name: 'Enable Main stage', exact: true }).click();
  await expect(disable).toBeEnabled();
  const available = await load();
  expect(available.capacity).toBe(initial.capacity);
  expect(available.stations.find((item) => item.id === station.id)).toMatchObject({
    name: station.name,
    enabled: true,
    reserved: true,
  });
  expect(
    available.queue.find((item) => item.matchId === target.matchId)!.eligibleStationIds,
  ).toContain(station.id);
  await page.getByRole('tab', { name: 'Run matches', exact: true }).press('Enter');
  await chooseOption(
    blockedRow.getByRole('combobox', { name: 'Named station', exact: true }),
    station.id,
  );
  await blockedRow.getByRole('button', { name: 'Start named station' }).click();
  await expect
    .poll(
      async () => (await load()).stations.find((item) => item.id === station.id)!.currentMatchId,
    )
    .toBe(target.matchId);
  await page.getByRole('tab', { name: 'Event setup', exact: true }).press('Enter');
  await expect(disable).toHaveAccessibleDescription(/Finish or release the active match/);
  const active = await load();
  expect(active.stations.find((item) => item.id === station.id)!.currentMatchId).toBe(
    target.matchId,
  );
  expect(active.capacity).toBe(initial.capacity);
  expect(active.active).toBe(0);
  await reject(resourceCommand(active, false), /station is still in use/i);
  // Availability changes are additive history; they never rewrite a completed set.
  const history = await query<{
    entries: {
      matchId: string | null;
      title: string;
      details: { command?: { kind: string; stationId?: string } };
    }[];
  }>(page.request, 'eventOps.live.history', { planId });
  expect(history.entries.filter((item) => item.title === 'Station capacity changed')).toHaveLength(
    2,
  );
  expect(
    history.entries.some(
      (item) =>
        item.matchId === firstMatch.id &&
        item.details.command?.kind === 'dispatch' &&
        item.details.command.stationId === station.id,
    ),
  ).toBe(true);
  await page.reload();
  await expect(setup).toBeVisible();
  await expect(
    setup.getByRole('button', { name: 'Disable Main stage', exact: true }),
  ).toBeDisabled();
  expect(
    (await query<Overview>(page.request, 'eventOps.overview', { planId })).matches.find(
      (match) => match.id === firstMatch.id,
    ),
  ).toMatchObject({
    status: 'complete',
    stationId: null,
    score1: 2,
    score2: 0,
    revision: firstMatch.revision + 1,
  });
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      (
        await new AxeBuilder({ page })
          .include('.ops-event-setup')
          .withTags(['wcag2a', 'wcag2aa'])
          .analyze()
      ).violations,
    ).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: testInfo.outputPath(`station-availability-${width}.png`),
      fullPage: true,
    });
  }
});

test('organisers can return a blocking call from the draw panel and resume in one step', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { planId, desk } = await night(page, 'Pause an unplayed draw', false);
  const ready = desk.locator('.dispatch-list [data-match-id]').first();
  const matchId = (await ready.getAttribute('data-match-id'))!;
  await ready.getByRole('button', { name: 'Call match' }).click();
  await expect(desk.getByRole('button', { name: 'Return untaken call' })).toBeVisible();
  const blocked = await page.request.post('/api/trpc/eventOps.unlockPools', {
    data: { planId, confirm: true },
  });
  expect(blocked.ok()).toBe(false);
  expect((await blocked.json()).error.message).toContain(
    'Return all untaken calls before pausing the draw.',
  );

  const drawTab = page.getByRole('tab', { name: 'Standings / draw', exact: true });
  const draw = page.getByRole('tabpanel', { name: 'Standings / draw', exact: true });
  await drawTab.click();
  await expect(draw.getByRole('button', { name: 'Pause unplayed draw' })).toHaveCount(0);
  await draw.getByRole('button', { name: /^Open call for/ }).press('Enter');
  const returnCall = desk.locator(`[data-match-id="${matchId}"]`).getByRole('button', {
    name: 'Return untaken call',
  });
  await expect(returnCall).toBeFocused();
  await returnCall.press('Enter');
  await expect(returnCall).toHaveCount(0);
  const before = await query<Overview>(page.request, 'eventOps.overview', { planId });

  await drawTab.click();
  await draw.getByRole('button', { name: 'Pause unplayed draw' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(draw.getByRole('heading', { name: 'Pool draw: Paused' })).toBeVisible();
  await draw.getByRole('button', { name: 'Resume pool draw' }).click();
  await expect(draw.getByRole('heading', { name: 'Pool draw: Soft-locked' })).toBeVisible();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  const resumed = await query<Overview>(page.request, 'eventOps.overview', { planId });
  expect(resumed.plan.drawPaused).toBe(false);
  expect(resumed.matches).toEqual(before.matches);
});

test('web-started Stage assignments are read-only on both cards and change through the queue', async ({
  page,
}) => {
  const { planId, desk } = await night(page, 'Shared stage release rehearsal', true, 'Stage');
  const load = () =>
    query<Awaited<ReturnType<typeof trpc.eventOps.overview.query>>>(
      page.request,
      'eventOps.overview',
      { planId },
    );
  const station = (await load()).stations.find((item) => item.name === 'Stage')!;
  const runTab = page.getByRole('tab', { name: 'Run matches', exact: true });
  const broadcastTab = page.getByRole('tab', { name: 'Broadcast', exact: true });
  const broadcast = page.getByRole('tabpanel', { name: 'Broadcast', exact: true });
  const dialog = page.getByRole('alertdialog', { name: 'Release match capacity' });
  const reason = dialog.getByRole('textbox', { name: 'Reason for release' });
  const confirm = dialog.getByRole('button', { name: 'Confirm release', exact: true });
  // Keep one real station in use until each surface confirms its release.
  for (const surface of ['Broadcast', 'Enter score'] as const) {
    const before = await load();
    const match = before.matches.find(
      (item) =>
        item.status === 'ready' &&
        !item.started &&
        item.availability.eligibleStationIds.includes(station.id),
    )!;
    await broadcastTab.press('Enter');
    await chooseOption(broadcast.getByRole('combobox', { name: 'Ready pairing' }), match.id);
    await broadcast
      .getByRole('button', { name: `Start on ${station.name}`, exact: true })
      .press('Enter');
    const card = matchCard(page, match.id);
    await expect(card.getByText('Match in progress', { exact: true })).toBeVisible();
    await card.getByRole('button', { name: 'Update live score', exact: true }).press('Enter');
    await card.getByRole('spinbutton').first().fill('1');
    await card.getByRole('button', { name: 'Save live score', exact: true }).press('Enter');
    await expect(card.getByText('Live game score · match still in progress')).toBeVisible();
    await expect
      .poll(async () => (await load()).matches.find((item) => item.id === match.id)?.liveScore1)
      .toBe(1);
    if (surface === 'Enter score') {
      await runTab.press('Enter');
      await desk
        .locator(`[data-match-id="${match.id}"]`)
        .getByRole('button', { name: surface, exact: true })
        .press('Enter');
      await expect(
        page
          .getByRole('dialog')
          .getByRole('form', { name: /Confirm the final result/ })
          .getByRole('spinbutton')
          .first(),
      ).toBeFocused();
      await page.keyboard.press('Escape');
    }
    const cardStation = card.getByRole('combobox', { name: `Station for ${match.label}` });
    await expect(cardStation).toHaveCount(0);
    await expect(card.getByText('Station · Stage', { exact: true })).toBeVisible();
    if (surface === 'Broadcast') {
      await expect(broadcast.getByRole('combobox', { name: 'Station', exact: true })).toBeEnabled();
    }
    const release = card.getByRole('button', { name: 'Release capacity', exact: true });
    await release.press('Enter');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).press('Enter');
    await expect(release).toBeFocused();
    const cancelled = await load();
    expect(cancelled.stations.find((item) => item.id === station.id)?.currentMatchId).toBe(
      match.id,
    );
    expect(cancelled.matches.find((item) => item.id === match.id)).toMatchObject({
      status: 'playing',
      started: true,
      stationId: station.id,
      liveScore1: 1,
      liveScore2: 0,
    });
    if (surface === 'Broadcast') {
      await release.press('Enter');
      await reason.fill('The stage needs to be cleared');
      // Another operator changes shared resources while the confirmation is open.
      await mutate(page.request, 'eventOps.live.command', {
        planId,
        requestId: crypto.randomUUID(),
        command: {
          kind: 'configureDispatch',
          capacity: 2,
          reservedStationIds: [station.id],
          expectedResourceRevision: cancelled.settings.resourceRevision,
        },
      });
      await confirm.press('Enter');
      await expect(broadcast.getByRole('alert')).toHaveText('Match or resources changed.');
      expect((await load()).stations.find((item) => item.id === station.id)?.currentMatchId).toBe(
        match.id,
      );
      await runTab.press('Enter');
      await expect(desk.getByText('0 / 2 in use', { exact: true })).toBeVisible();
      await broadcastTab.press('Enter');
    }
    await release.press('Enter');
    await expect(confirm).toBeDisabled();
    await reason.fill('The stage needs to be cleared');
    await confirm.press('Enter');
    await expect(release).toHaveCount(0);
    const released = await load();
    expect(released.stations.find((item) => item.id === station.id)?.currentMatchId).toBeNull();
    expect(released.matches.find((item) => item.id === match.id)).toMatchObject({
      status: 'ready',
      started: true,
      stationId: null,
      liveScore1: 1,
      liveScore2: 0,
    });
    if (surface === 'Enter score') {
      await expect(cardStation).toHaveCount(0);
      await expect(card.getByText('No station assigned', { exact: true })).toBeVisible();
      const readyRow = desk.locator(`[data-match-id="${match.id}"]`);
      await readyRow.getByRole('button', { name: 'Call options' }).click();
      await chooseOption(readyRow.getByRole('combobox', { name: 'Named station' }), station.id);
      await readyRow.getByRole('button', { name: 'Start named station' }).press('Enter');
      await expect(card.getByText('Station · Stage', { exact: true })).toBeVisible();
      const restarted = await load();
      expect(restarted.stations.find((item) => item.id === station.id)?.currentMatchId).toBe(
        match.id,
      );
      expect(restarted.matches.find((item) => item.id === match.id)).toMatchObject({
        status: 'playing',
        started: true,
        stationId: station.id,
        liveScore1: 1,
        liveScore2: 0,
      });
    }
  }
});
