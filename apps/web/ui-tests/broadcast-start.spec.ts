import { readFileSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { Command, Desk } from '../src/pages/admin/dispatchTypes';
import { chooseOption } from '../test-support/controls';
import { bracketCaptureOptions, mockEvent, PLAN_ID, ready } from './fixtures';

const captureStyle = readFileSync(bracketCaptureOptions.stylePath, 'utf8');
const alias = 'Alexandria with a long tournament alias from Western Sydney';

async function stageFixture(page: Page, useDefault = false) {
  const { overview, unexpected, mutationResponses } = await mockEvent(page, {
    role: 'admin',
    idle: true,
  });
  const station = overview.stations[0]!;
  Object.assign(station, { name: 'Stage', currentMatchId: null, status: 'free' });
  const [match, waiting] = overview.matches.filter((row) => row.status === 'ready');
  Object.assign(match!, { player1Name: alias, label: 'Semi-final 1' });
  Object.assign(waiting!, { label: 'Awaiting score review' });
  const deskStation = {
    id: station.id,
    name: station.name,
    enabled: true,
    reserved: true,
    revision: 0,
    currentMatchId: null as string | null,
  };
  const row: Desk['queue'][number] = {
    matchId: match!.id,
    state: 'ready',
    waitingSince: 0,
    downstream: 0,
    reason: 'TO order',
    canStart: true,
    canDispatchOrdinary: false,
    eligibleStationIds: [station.id],
    reasons: [],
  };
  const desk: Desk = {
    mode: 'shared',
    capacity: 1,
    active: 1,
    overCapacity: 0,
    resourceRevision: 12,
    queueRevision: 0,
    stations: [deskStation],
    entrants: [],
    pools: [],
    queue: [
      row,
      {
        ...row,
        matchId: waiting!.id,
        state: 'blocked',
        canStart: false,
        eligibleStationIds: [],
        reasons: [
          { code: 'score_review_pending', message: 'This match has a score awaiting TO review.' },
        ],
      },
    ],
  };
  overview.reports = [];
  Object.assign(overview, {
    operatorDispatch: desk,
    sharedDispatch: { active: 1, capacity: 1, overCapacity: 0 },
    twitchBroadcast: { revision: 0, promotion: null },
  });
  if (useDefault) {
    const floor = { ...station, id: 'floor-first', name: 'Floor 1' };
    overview.stations.unshift(floor);
    desk.stations.unshift({ ...deskStation, id: floor.id, name: floor.name });
  }
  const url = `/operate/${PLAN_ID}?view=broadcast${useDefault ? '' : `&station=${station.id}`}`;
  const panel = page.getByRole('tabpanel', { name: 'Broadcast', exact: true });
  const picker = panel.getByRole('combobox', { name: 'Ready pairing' });
  const start = panel.getByRole('button', { name: 'Start on Stage', exact: true });
  return {
    overview,
    mutationResponses,
    desk,
    deskStation,
    row,
    station,
    match: match!,
    unexpected,
    url,
    panel,
    picker,
    start,
  };
}

for (const theme of ['dark', 'light'] as const)
  for (const width of [390, 1440])
    test(`Broadcast offers only eligible Stage pairings at ${width}px in ${theme}`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
      const { match, panel, picker, start, station, url, unexpected } = await stageFixture(
        page,
        true,
      );
      await page.goto(url);
      await expect(panel.getByRole('combobox', { name: 'Station', exact: true })).toHaveAttribute(
        'data-value',
        station.id,
      );
      await expect(picker).toContainText('Choose a pairing');
      await expect(start).toBeDisabled();
      await picker.press('Enter');
      const menu = page.getByRole('listbox');
      await expect(menu.getByRole('option')).toHaveCount(2);
      await expect(menu.getByText('Awaiting score review', { exact: false })).toHaveCount(0);
      const choice = menu.getByRole('option', { name: /Semi-final 1.*Alexandria/ });
      await choice.press('Enter');
      await expect(picker).toHaveAttribute('data-value', match.id);
      await expect(start).toBeEnabled();
      await expect(start).toHaveAccessibleDescription(`${alias} vs ${match.player2Name}`);
      await expect(
        panel.getByText(`${alias} vs ${match.player2Name}`, { exact: true }),
      ).toBeVisible();
      await ready(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
          .violations,
      ).toEqual([]);
      await page.screenshot({
        path: testInfo.outputPath('broadcast-start.png'),
        fullPage: true,
        style: captureStyle,
      });
      expect(unexpected).toEqual([]);
    });

test('Broadcast requires a fresh choice after the queue or resource changes', async ({ page }) => {
  const { desk, row, match, panel, picker, start, url, unexpected } = await stageFixture(page);
  await page.goto(url);
  await chooseOption(picker, match.id);
  desk.resourceRevision++;
  await expect(start).toBeDisabled();
  await expect(
    panel.getByText('The queue or station setup changed. Choose a pairing again.'),
  ).toBeVisible();
  await chooseOption(picker, match.id);
  match.revision++;
  await expect(start).toBeDisabled();
  await expect(picker).toHaveAttribute('data-value', '');
  await chooseOption(picker, match.id);
  row.state = 'blocked';
  await expect(panel.getByText('No pairings are ready for this station.')).toBeVisible();
  row.state = 'ready';
  await expect(picker).toHaveAttribute('data-value', '');
  await expect(start).toBeDisabled();
  expect(unexpected).toEqual([]);
});

test('Broadcast keeps occupied, disabled and station-only setup interlocks', async ({ page }) => {
  const { desk, deskStation, station, match, panel, picker, url, unexpected } =
    await stageFixture(page);
  await page.goto(url);
  await expect(picker).toBeVisible();
  deskStation.enabled = false;
  await expect(picker).toHaveCount(0);
  deskStation.enabled = true;
  await expect(picker).toBeVisible();
  desk.mode = 'station';
  await expect(picker).toHaveCount(0);
  desk.mode = 'shared';
  await expect(picker).toBeVisible();

  station.currentMatchId = 'unresolved-occupancy';
  await expect(picker).toHaveCount(0);
  Object.assign(match, { status: 'playing', started: false, called: true, stationId: station.id });
  station.currentMatchId = match.id;
  deskStation.currentMatchId = match.id;
  await expect(panel.getByText('Playing now', { exact: true })).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Mark playing' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Finish match' })).toBeEnabled();
  await expect(panel.getByRole('button', { name: 'Return untaken call' })).toBeEnabled();
  await expect(picker).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

test('Run retries the exact Broadcast start after a lost response', async ({ page }) => {
  const { desk, deskStation, row, station, match, panel, picker, start, url, unexpected } =
    await stageFixture(page);
  const requests: { planId: string; requestId: string; command: Command }[] = [];
  let loseResponse!: () => void;
  const held = new Promise<void>((resolve) => {
    loseResponse = resolve;
  });
  await page.route('**/api/trpc/eventOps.live.command*', async (route) => {
    const batch = new URL(route.request().url()).searchParams.has('batch');
    const body = route.request().postDataJSON();
    requests.push(batch ? body[0] : body);
    if (requests.length === 1) {
      await held;
      await route.abort('failed');
      return;
    }
    Object.assign(match, { status: 'playing', started: true, stationId: station.id });
    station.currentMatchId = match.id;
    deskStation.currentMatchId = match.id;
    row.state = 'playing';
    desk.resourceRevision++;
    const result = { result: { data: {} } };
    await route.fulfill({ json: batch ? [result] : result });
  });
  try {
    await page.goto(url);
    await chooseOption(picker, match.id);
    await expect(picker).toBeFocused();
    await start.press('Enter');
    await expect.poll(() => requests.length).toBe(1);
    const run = page.getByRole('tabpanel', { name: 'Run matches', exact: true });
    await page.getByRole('tab', { name: 'Run matches', exact: true }).press('Enter');
    const readyRow = run.locator(`[data-match-id="${match.id}"]`);
    await readyRow.getByRole('button', { name: 'Call options' }).press('Enter');
    const retry = readyRow.getByRole('button', { name: 'Start named station', exact: true });
    await expect(retry).toBeDisabled();
    loseResponse();
    await expect(run.getByRole('alert')).toBeVisible();
    const stationPicker = readyRow.getByRole('combobox', { name: 'Named station' });
    await chooseOption(stationPicker, station.id);
    await expect(stationPicker).toBeFocused();
    await retry.press('Enter');
    await expect.poll(() => requests.length).toBe(2);
    expect(requests[0]).toMatchObject({
      planId: PLAN_ID,
      requestId: expect.any(String),
      command: {
        kind: 'dispatch',
        matchId: match.id,
        stationId: station.id,
        expectedRevision: match.revision,
        expectedResourceRevision: 12,
        callOnly: false,
      },
    });
    expect(requests[1]).toEqual(requests[0]);
    await page.getByRole('tab', { name: 'Broadcast', exact: true }).press('Enter');
    await expect(panel.getByRole('button', { name: 'Finish match', exact: true })).toBeVisible();
    await expect(picker).toHaveCount(0);
    expect(unexpected).toEqual([]);
  } finally {
    loseResponse();
  }
});

test('Broadcast keeps a score draft on its automatic station during polling', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { overview, unexpected } = await mockEvent(page, { role: 'admin' });
  const [floor, other] = [overview.stations[0]!, overview.stations[1]!];
  floor.name = 'Floor 1';
  other.name = 'Floor 2';
  const match = overview.matches.find(({ id }) => id === floor.currentMatchId)!;
  const playing = { ...match, player1Name: alias };
  Object.assign(match, { status: 'ready', stationId: null, started: false });
  overview.stations = [];
  await page.goto(`/operate/${PLAN_ID}?view=broadcast`);
  const panel = page.getByRole('tabpanel', { name: 'Broadcast', exact: true });
  const station = panel.getByRole('combobox', { name: 'Station', exact: true });
  const overlay = panel.getByRole('link', { name: 'Open station overlay ↗', exact: true });
  await expect(station).toContainText('No stations configured');

  Object.assign(match, playing);
  overview.stations = [floor, other];
  await expect(station).toHaveAttribute('data-value', floor.id);
  await panel.getByRole('button', { name: 'Update live score', exact: true }).click();
  const scores = panel.locator('.ops-score-form').getByRole('spinbutton');
  await scores.nth(0).fill('2');
  await scores.nth(1).fill('1');

  other.name = 'Stage';
  overview.settings.resourceRevision++;
  await station.press('Enter');
  await expect(page.getByRole('option', { name: 'Stage', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(station).toHaveAttribute('data-value', floor.id);
  await expect(overlay).toHaveAttribute('href', `/overlay/${PLAN_ID}?station=${floor.id}`);
  await expect(scores.nth(0)).toHaveValue('2');
  await expect(scores.nth(1)).toHaveValue('1');
  await panel
    .getByRole('button', { name: 'Intermission browser sources', exact: true })
    .press('Enter');
  const automatic = panel.getByRole('link', { name: /^Automatic intermission overlay/ });
  await expect(automatic).toHaveAttribute(
    'href',
    `/overlay/${PLAN_ID}?station=${floor.id}&presentation=auto&controls=preview`,
  );
  await ready(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: testInfo.outputPath('broadcast-score-draft.png'),
    fullPage: true,
    style: captureStyle,
  });

  Object.assign(match, {
    stationId: null,
    status: 'complete',
    score1: 2,
    score2: 0,
    winnerId: match.player1Id,
    outcome: 'played',
    revision: match.revision + 1,
  });
  overview.stations = [other];
  await expect(station).toHaveAttribute('data-value', other.id);
  await expect(scores).toHaveCount(0);
  await expect(overlay).toHaveAttribute('href', `/overlay/${PLAN_ID}?station=${other.id}`);
  expect(unexpected).toEqual([]);
});

test('Broadcast first opened from Run uses the latest automatic station', async ({ page }) => {
  const { overview, unexpected } = await mockEvent(page, { role: 'admin' });
  const [floor, other] = [overview.stations[0]!, overview.stations[1]!];
  floor.name = 'Floor 1';
  other.name = 'Floor 2';
  await page.goto(`/operate/${PLAN_ID}?view=run`);
  const run = page.getByRole('tabpanel', { name: 'Run matches', exact: true });
  await expect(run).toBeVisible();
  other.name = 'Stage';
  await expect(run.locator('#station-board').getByText('Stage', { exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Broadcast', exact: true }).press('Enter');
  const panel = page.getByRole('tabpanel', { name: 'Broadcast', exact: true });
  await expect(panel.getByRole('combobox', { name: 'Station', exact: true })).toHaveAttribute(
    'data-value',
    other.id,
  );
  expect(unexpected).toEqual([]);
});

for (const theme of ['dark', 'light'] as const)
  for (const width of [390, 1440])
    test(`Broadcast opens and withdraws Crowd Picks at ${width}px in ${theme}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
      const { match, panel, picker, station, url, overview, mutationResponses, unexpected } =
        await stageFixture(page);
      const eligible = [{ matchId: match.id, stationIds: [station.id] }];
      const projection = { latest: null as object | null, eligible };
      Object.assign(overview, { crowdPicksDesk: projection });
      const requests: unknown[] = [];
      mutationResponses.set('eventOps.crowdPicks.feature', (input) => {
        requests.push(input);
        projection.latest = {
          status: 'open',
          canWithdraw: true,
          matchId: match.id,
          stationId: station.id,
          player1Id: match.player1Id,
          player2Id: match.player2Id,
        };
        projection.eligible = [];
        return null;
      });
      mutationResponses.set('eventOps.crowdPicks.withdraw', (input) => {
        requests.push(input);
        projection.latest = { ...projection.latest, status: 'void', canWithdraw: false };
        return null;
      });
      await page.goto(url);
      const picks = panel.getByRole('region', { name: 'Crowd Picks' });
      await expect(picks.getByText('Choose a ready pairing to open picks.')).toBeVisible();
      await chooseOption(picker, match.id);
      const open = picks.getByRole('button', { name: 'Open Crowd Picks', exact: true });
      await expect(open).toBeEnabled();
      await open.press('Enter');
      await expect(
        picks.getByText('Picks open · Start the set before the first game.'),
      ).toBeVisible();
      expect(requests[0]).toMatchObject({
        planId: PLAN_ID,
        matchId: match.id,
        stationId: station.id,
        expectedMatchRevision: match.revision,
        expectedResourceRevision: 12,
        requestId: expect.any(String),
      });
      await ready(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
          .violations,
      ).toEqual([]);
      await page.screenshot({
        path: info.outputPath('crowd-picks-broadcast.png'),
        fullPage: true,
        style: captureStyle,
      });
      await picks.getByRole('button', { name: 'Withdraw picks', exact: true }).click();
      const dialog = page.getByRole('alertdialog', { name: 'Withdraw Crowd Picks?' });
      await dialog.getByRole('button', { name: 'Withdraw picks', exact: true }).click();
      await expect(picks.getByText('Picks withdrawn or voided.')).toBeVisible();
      expect(requests[1]).toMatchObject({
        planId: PLAN_ID,
        matchId: match.id,
        requestId: expect.any(String),
      });
      expect(unexpected).toEqual([]);
    });
