import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { Command, Desk } from '../src/pages/admin/dispatchTypes';
import { mockEvent, PLAN_ID, ready } from './fixtures';

async function activeStage(page: Page) {
  const { overview, responses, unexpected } = await mockEvent(page, { role: 'admin' });
  const match = overview.matches.find((item) => item.status === 'playing')!;
  const station = overview.stations.find((item) => item.currentMatchId === match.id)!;
  Object.assign(match, {
    player1Name: 'Alexandria with a long tournament alias from Western Sydney',
    started: true,
    score1: 1,
    score2: 0,
    liveScore1: 1,
    liveScore2: 0,
    resourceRevision: 12,
  });
  const desk: Desk = {
    mode: 'shared',
    capacity: 1,
    active: 0,
    overCapacity: 0,
    resourceRevision: 12,
    queueRevision: 0,
    stations: [{ ...station, enabled: true, reserved: true, revision: 0 }],
    entrants: [],
    pools: [],
    queue: [
      {
        matchId: match.id,
        state: 'playing',
        waitingSince: 0,
        downstream: 0,
        reason: 'Playing',
        canStart: false,
        canDispatchOrdinary: false,
        eligibleStationIds: [],
        reasons: [],
      },
    ],
  };
  Object.assign(overview, {
    operatorDispatch: desk,
    sharedDispatch: { active: 0, capacity: 1, overCapacity: 0 },
  });
  overview.reports = [];
  const active = page.locator(`article[data-match-id="${match.id}"]`);
  const broadcastUrl = `/operate/${PLAN_ID}?view=broadcast&station=${station.id}`;
  const details = async () => {
    await page.getByRole('tab', { name: 'Run matches', exact: true }).press('Enter');
    await active.getByRole('button', { name: 'Enter score', exact: true }).press('Enter');
    await expect(
      page
        .getByRole('dialog')
        .getByRole('form', { name: /Confirm the final result/ })
        .getByRole('spinbutton')
        .first(),
    ).toBeFocused();
    await page.keyboard.press('Escape');
  };
  const card = page.locator('article.ops-match:visible');
  const release = card.getByRole('button', { name: 'Release capacity', exact: true });
  return {
    match,
    station,
    desk,
    responses,
    unexpected,
    broadcastUrl,
    details,
    card,
    release,
    active,
  };
}

for (const theme of ['dark', 'light'] as const)
  for (const width of [390, 1440])
    test(`shared match cards confirm a Stage release at ${width}px in ${theme}`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
      const { broadcastUrl, details, card, release, station, unexpected } = await activeStage(page);
      await page.goto(broadcastUrl);
      await ready(page);
      const dialog = page.getByRole('alertdialog', { name: 'Release match capacity' });
      for (const surface of ['broadcast', 'details'] as const) {
        if (surface === 'details') await details();
        await expect(card.locator('.ops-contestant b')).toHaveText(['1', '0']);
        await expect(card.getByRole('combobox', { name: /^Station for/ })).toHaveCount(0);
        await expect(card.getByText(`Station · ${station.name}`, { exact: true })).toBeVisible();
        await page.screenshot({
          path: testInfo.outputPath(`${surface}-active.png`),
          fullPage: true,
        });
        await release.press('Enter');
        await expect(dialog).toHaveAccessibleDescription(
          /Actual play and live scores remain recorded/,
        );
        await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
        const reason = dialog.getByRole('textbox', { name: 'Reason for release' });
        const confirm = dialog.getByRole('button', { name: 'Confirm release' });
        await expect(confirm).toBeDisabled();
        await page.keyboard.press('Tab');
        await expect(reason).toBeFocused();
        await page.keyboard.type('The station has lost power');
        await expect(confirm).toBeEnabled();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        expect(
          (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
            .violations,
        ).toEqual([]);
        await page.screenshot({ path: testInfo.outputPath(`${surface}-confirm.png`) });
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(release).toBeFocused();
      }
      expect(unexpected).toEqual([]);
    });

test('the match card release stays offline-safe and retries the same command from the active row', async ({
  page,
  context,
}) => {
  const { match, station, desk, broadcastUrl, card, release, active, unexpected } =
    await activeStage(page);
  const requests: { planId: string; requestId: string; command: Command }[] = [];
  let loseResponse!: () => void;
  const pendingResponse = new Promise<void>((resolve) => {
    loseResponse = resolve;
  });
  await page.route('**/api/trpc/eventOps.live.command*', async (route) => {
    const batch = new URL(route.request().url()).searchParams.has('batch');
    const body = route.request().postDataJSON();
    requests.push(batch ? body[0] : body);
    if (requests.length === 1) {
      await pendingResponse;
      await route.abort('failed');
      return;
    }
    const response = { result: { data: {} } };
    Object.assign(match, { status: 'ready', stationId: null });
    station.currentMatchId = null;
    desk.stations[0]!.currentMatchId = null;
    desk.queue[0]!.state = 'ready';
    await route.fulfill({ json: batch ? [response] : response });
  });
  try {
    await page.goto(broadcastUrl);
    const dialog = page.getByRole('alertdialog');
    const confirm = dialog.getByRole('button', { name: 'Confirm release', exact: true });
    const reason = dialog.getByRole('textbox', { name: 'Reason for release' });
    await release.press('Enter');
    await reason.fill('The station has lost power');
    // Simulate the browser losing connectivity while the operator reads the prompt.
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(page.getByText('Live updates interrupted.', { exact: false })).toBeAttached();
    await confirm.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(release).toBeDisabled();
    expect(requests).toHaveLength(0);
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(release).toBeEnabled();
    await release.press('Enter');
    await reason.fill('The station has lost power');
    await confirm.press('Enter');
    await expect.poll(() => requests.length).toBe(1);
    await expect(card.getByRole('button', { name: 'Update live score' })).toBeDisabled();
    await expect(card.getByRole('button', { name: 'Finish match' })).toBeDisabled();
    await page.getByRole('tab', { name: 'Run matches', exact: true }).press('Enter');
    const retry = active.getByRole('button', { name: 'Release capacity', exact: true });
    await expect(retry).toBeDisabled();
    loseResponse();
    const queue = page.getByRole('region', { name: 'TO match queue', exact: true });
    await expect(queue.getByRole('alert')).toBeVisible();
    await retry.press('Enter');
    await expect(reason).toHaveValue('The station has lost power');
    await confirm.press('Enter');
    await expect(retry).toHaveCount(0);
    expect(requests[0]).toEqual({
      planId: PLAN_ID,
      requestId: expect.any(String),
      command: {
        kind: 'matchControl',
        matchId: match.id,
        status: 'ready',
        stationId: null,
        reason: null,
        releaseReason: 'The station has lost power',
        expectedRevision: match.revision,
        expectedResourceRevision: 12,
      },
    });
    expect(requests).toEqual([requests[0], requests[0]]);
    expect(unexpected).toEqual([]);
  } finally {
    loseResponse();
  }
});

test('browser Back dismisses a release prompt when leaving the event in the same document', async ({
  page,
}) => {
  const { broadcastUrl, release, responses } = await activeStage(page);
  Object.assign(responses, {
    'public.leaderboard': {
      rows: [],
      eventCount: 0,
      computedAt: null,
      model: 'test',
      activityPolicy: { graceEvents: 1, penaltyPerEvent: 10, penaltyCap: 100 },
    },
    'public.ratingHistory': { players: [], events: [] },
    'public.tournaments': [],
    'eventOps.publicEvents': [],
  });
  const writes: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/api/trpc/'))
      writes.push(new URL(request.url()).pathname);
  });
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Currently live' })).toBeVisible();
  // The assigned event is a direct link. Add it to the live SPA's history without a document load.
  await page.evaluate((url) => {
    document.documentElement.dataset.releaseTest = 'same document';
    history.pushState(null, '', url);
  }, broadcastUrl);
  await release.press('Enter');
  const dialog = page.getByRole('alertdialog', { name: 'Release match capacity' });
  await expect(dialog).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL('/');
  await expect(page.locator('#home-live-title')).toBeAttached();
  await expect(page.locator('html')).toHaveAttribute('data-release-test', 'same document');
  await expect(dialog).toBeHidden();
  await page.goForward();
  await expect(release).toBeEnabled();
  await expect(dialog).toBeHidden();
  expect(writes).toEqual([]);
});

test('browser Back dismisses a release prompt when switching to another mounted workspace view', async ({
  page,
}) => {
  const { broadcastUrl, details, release, unexpected } = await activeStage(page);
  await page.goto(broadcastUrl);
  await details();
  await release.press('Enter');
  const dialog = page.getByRole('alertdialog', { name: 'Release match capacity' });
  await expect(dialog).toBeVisible();
  await page.goBack();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('tab', { name: 'Broadcast', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.goForward();
  await expect(page.getByRole('tab', { name: 'Run matches', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(release).toBeEnabled();
  await expect(dialog).toBeHidden();
  expect(unexpected).toEqual([]);
});
