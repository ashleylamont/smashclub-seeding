import { expect, test } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { mockEvent, PLAN_ID, ready } from './fixtures';
import { chooseOption } from '../test-support/controls';

for (const alias of ['live', 'guest'])
  test(`${alias} printed link preserves event, pool, player and station in the canonical hub`, async ({
    page,
  }) => {
    const fixture = await mockEvent(page);
    const match = fixture.snapshot.matches.find((item) => item.status === 'playing')!;
    const params = new URLSearchParams({
      pool: `${match.division}:${match.poolIndex}`,
      player: match.player1Id!,
      station: match.stationId!,
    });
    await page.goto(`/${alias}/${PLAN_ID}?${params}`);
    await expect(page).toHaveURL(new RegExp(`/play/${PLAN_ID}\\?`));
    await expect(page.getByRole('combobox', { name: 'Find your matches' })).toHaveAttribute(
      'data-value',
      match.player1Id!,
    );
    await page.getByRole('tab', { name: 'Matches', exact: true }).click();
    await expect(page.getByLabel('Your pool')).toHaveAttribute(
      'data-value',
      `${match.division}:${match.poolIndex}`,
    );
    await page.getByRole('button', { name: /Match filters/ }).click();
    await expect(page.getByRole('combobox', { name: 'Station', exact: true })).toHaveAttribute(
      'data-value',
      match.stationId!,
    );
    await expect(page.getByRole('link', { name: 'Smash Club', exact: true })).toHaveAttribute(
      'href',
      '/',
    );
    for (const [label, id] of [
      ['Pools', 'event-pools'],
      ['Brackets', 'event-brackets'],
      ['Results', 'event-results'],
    ]) {
      const tab = page.getByRole('tab', { name: label, exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator(`#${id}`)).toBeVisible();
      if (label === 'Pools')
        await expect(
          page.getByRole('heading', { name: 'Pool progress & standings' }),
        ).toBeVisible();
      if (label === 'Brackets')
        await expect(page.locator('#event-brackets')).toContainText('Brackets will appear here');
    }
    await page.getByRole('tab', { name: 'Matches', exact: true }).click();
    await expect(page.locator('article.ops-match input')).toHaveCount(0);
    expect(fixture.unexpected).toEqual([]);
  });

test('phone hub retains score drafts through section navigation, offline recovery and scheduling refresh', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await mockEvent(page, { role: 'player' });
  await page.goto(`/play/${PLAN_ID}`);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  const match = fixture.snapshot.matches.find((item) => item.status === 'playing')!;
  const card = page.locator('article.ops-match').filter({ hasText: match.label });
  await card.getByRole('spinbutton').nth(0).fill('2');
  for (const section of ['Pools', 'Brackets', 'Results']) {
    await page.getByRole('tab', { name: section, exact: true }).click();
    await expect(page.getByRole('tabpanel', { name: section, exact: true })).toBeVisible();
    await page.getByRole('tab', { name: 'Matches', exact: true }).click();
    await expect(card.getByRole('spinbutton').nth(0)).toHaveValue('2');
  }
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await expect(page.getByRole('alert')).toContainText('Live updates interrupted');
  await expect(card.getByRole('button', { name: /Submit score/ })).toHaveCount(0);
  const matches = page.getByRole('region', { name: 'Find my matches and report scores' });
  const recovery = matches.getByText('Score reporting will resume when live updates recover.', {
    exact: false,
  });
  await expect(recovery).toHaveCount(1);
  await expect(recovery).toContainText('Your draft is kept.');
  await expect(card.getByText('Your score draft is kept', { exact: false })).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(card.getByRole('spinbutton').nth(0)).toHaveValue('2');
  match.revision++;
  await expect(card).toContainText('Match details changed');
  await expect(card.getByRole('spinbutton').nth(0)).toHaveValue('2');
  await expect(card.getByRole('button', { name: /Submit score/ })).toBeDisabled();
  await card.getByRole('button', { name: 'Reload match' }).click();
  await expect(card.getByRole('spinbutton').nth(0)).toHaveValue('2');
  await expect(recovery).toHaveCount(0);
  fixture.snapshot.plan.drawPaused = true;
  const paused = page.getByText('The draw is paused. Reporting reopens when play resumes.');
  await expect(paused).toHaveCount(1);
  await expect(card.getByRole('spinbutton')).toHaveCount(0);
  await expect(recovery).toHaveCount(0);
  fixture.snapshot.plan.drawPaused = false;
  await expect(card.getByRole('spinbutton').nth(0)).toHaveValue('2');
  await expect(paused).toHaveCount(0);
  await ready(page);
  expect(
    (
      await new AxeBuilder({ page })
        .include('.player-event-hub')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze()
    ).violations,
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('unified-player-hub-phone.png'),
    fullPage: true,
  });
  expect(fixture.unexpected).toEqual([]);
});

test('signed-in attendee redeems old QR into guest adapter when account reporting is disabled', async ({
  page,
}, testInfo) => {
  const fixture = await mockEvent(page, { role: 'player' });
  fixture.snapshot.settings.playerReports = false;
  const invitation = 'fixture-invitation-secret';
  const sessionToken = 'fixture-guest-session-secret'.repeat(2);
  fixture.responses['eventOps.guests.redeem'] = { sessionToken, expiresAt: null };
  fixture.responses['eventOps.guests.matches'] = { ...fixture.snapshot, reports: [] };
  fixture.responses['eventOps.guests.submit'] = { status: 'pending', isDispute: false };
  const urls: string[] = [];
  page.on('request', (request) => urls.push(request.url()));
  await page.goto(`/guest/${PLAN_ID}?pool=upper%3A0#token=${invitation}`);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/play/${PLAN_ID}\\?pool=upper%3A0$`));
  await expect(
    page.getByText('Reporting with your venue guest pass.', { exact: true }),
  ).toBeVisible();
  await expect(page.locator('.guest-pass-expiry')).toContainText('valid until revoked');
  const card = page.locator('article.ops-match').first();
  await card.getByRole('spinbutton').nth(0).fill('2');
  await card.getByRole('button', { name: /Submit score/ }).click();
  await expect(card).toContainText('Thanks! A TO will review your score.');
  await page.getByRole('tab', { name: 'Pools', exact: true }).click();
  await page.reload();
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  await expect(page.locator('.guest-pass-expiry')).toContainText('valid until revoked');
  expect(urls.some((url) => url.includes(invitation) || url.includes(sessionToken))).toBe(false);
  expect(fixture.unexpected).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath('unified-player-hub-desktop.png'),
    fullPage: true,
  });
});

for (const theme of ['dark', 'light'] as const)
  for (const width of [390, 1440])
    test(`${theme} ${width}px score draft survives changing the player filter`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
      const fixture = await mockEvent(page, { role: 'player' });
      const match = fixture.snapshot.matches.find((item) => item.status === 'playing')!;
      const other = fixture.snapshot.matches.find(
        ({ player1Id }) =>
          player1Id && player1Id !== match.player1Id && player1Id !== match.player2Id,
      )!;
      await page.goto(`/play/${PLAN_ID}#my-matches`);
      const card = page.locator('article.ops-match').filter({ hasText: match.label });
      const scores = card.getByRole('spinbutton');
      await scores.nth(0).fill('2');
      await scores.nth(1).fill('1');
      const filter = page.getByRole('combobox', { name: 'Find your matches' });
      await chooseOption(filter, other.player1Id!);
      await expect(card).toHaveCount(0);

      await page.getByRole('button', { name: 'Clear player' }).press('Enter');
      await expect(filter).toBeFocused();
      await expect(scores.nth(0)).toHaveValue('2');
      await expect(scores.nth(1)).toHaveValue('1');
      await expect(card.locator('.ops-match-meta')).toContainText('Draft');
      await expect(card.getByRole('button', { name: /Submit score/ })).toBeEnabled();
      await expect(card).toContainText('Alex with a long tournament alias');
      expect(fixture.submissions).toEqual([]);

      await ready(page);
      await card.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath('restored-score-draft.png') });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      expect(
        (
          await new AxeBuilder({ page })
            .include('.player-event-hub')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
      expect(fixture.unexpected).toEqual([]);
    });

test('retry keeps the same report request and scores after a transport failure and filtering', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { role: 'player' });
  const requests: Record<string, unknown>[] = [];
  let fail = true;
  await page.route('**/api/trpc/eventOps.reportScore*', async (route) => {
    const body = JSON.parse(route.request().postData()!);
    requests.push(new URL(route.request().url()).searchParams.has('batch') ? body[0] : body);
    if (!fail) return route.fallback();
    fail = false;
    const error = {
      error: {
        message: 'Temporary reporting failure. Try again.',
        code: -32603,
        data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 },
      },
    };
    await route.fulfill({
      status: 500,
      json: new URL(route.request().url()).searchParams.has('batch') ? [error] : error,
    });
  });
  await page.goto(`/play/${PLAN_ID}`);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  const match = fixture.snapshot.matches.find((item) => item.status === 'playing')!;
  const card = page.locator('article.ops-match').filter({ hasText: match.label });
  await card.getByRole('spinbutton').nth(0).fill('2');
  await card.getByRole('spinbutton').nth(1).fill('1');
  await card.getByRole('button', { name: 'Add characters (optional)' }).click();
  await chooseOption(page.getByRole('dialog').getByRole('combobox').first(), 'fox');
  await page.getByRole('dialog').getByRole('button', { name: 'Done', exact: true }).click();
  await card.getByRole('button', { name: /Submit score/ }).click();
  await expect(card.getByRole('alert')).toContainText('Temporary reporting failure');
  const filter = page.getByRole('combobox', { name: 'Find your matches' });
  const other = fixture.snapshot.matches.find(
    ({ player1Id }) => player1Id && player1Id !== match.player1Id && player1Id !== match.player2Id,
  )!;
  await chooseOption(filter, other.player1Id!);
  await expect(card).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear player' }).press('Enter');
  await expect(card.getByRole('spinbutton').nth(0)).toHaveValue('2');
  await expect(card.getByRole('spinbutton').nth(1)).toHaveValue('1');
  await expect(card.getByRole('button', { name: 'Edit characters (1)' })).toBeVisible();
  await expect(card.getByRole('alert')).toContainText('Temporary reporting failure');
  await card.getByRole('button', { name: /Submit score/ }).click();
  await expect(card).toContainText('Score submitted for TO approval');
  expect(requests).toHaveLength(2);
  expect(requests[0]).toMatchObject({
    matchId: match.id,
    expectedRevision: match.revision,
    requestId: expect.any(String),
    score1: 2,
    score2: 1,
    characterPicks: [{ playerId: match.player1Id, characters: ['fox'] }],
  });
  expect(requests[1]).toEqual(requests[0]);
  expect(fixture.unexpected).toEqual([]);
});

test('a draft restored by a filter still requires reloading after a revision change', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { role: 'player' });
  const match = fixture.snapshot.matches.find((item) => item.status === 'playing')!;
  const other = fixture.snapshot.matches.find(
    ({ player1Id }) => player1Id && player1Id !== match.player1Id && player1Id !== match.player2Id,
  )!;
  await page.goto(`/play/${PLAN_ID}`);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  const card = page.locator('article.ops-match').filter({ hasText: match.label });
  const scores = card.getByRole('spinbutton');
  await scores.nth(0).fill('2');
  await scores.nth(1).fill('1');
  const filter = page.getByRole('combobox', { name: 'Find your matches' });
  await chooseOption(filter, other.player1Id!);
  await expect(card).toHaveCount(0);
  match.revision++;
  await page.waitForResponse((response) => response.url().includes('eventOps.snapshot'));
  await page.getByRole('button', { name: 'Clear player' }).press('Enter');
  await expect(scores.nth(0)).toHaveValue('2');
  await expect(scores.nth(1)).toHaveValue('1');
  await expect(card.getByRole('button', { name: /Submit score/ })).toBeDisabled();
  await card.getByRole('button', { name: 'Reload match' }).click();
  await expect(scores.nth(0)).toHaveValue('2');
  await expect(scores.nth(1)).toHaveValue('1');
  await expect(card.getByRole('button', { name: /Submit score/ })).toBeEnabled();
  expect(fixture.submissions).toEqual([]);
});

test('an official result recorded while filtered out clears the open score draft', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { role: 'player' });
  fixture.snapshot.settings.scoreReportingMode = 'approve_unless_disputed';
  const match = fixture.snapshot.matches.find((item) => item.status === 'playing')!;
  const other = fixture.snapshot.matches.find(
    ({ player1Id }) => player1Id && player1Id !== match.player1Id && player1Id !== match.player2Id,
  )!;
  await page.goto(`/play/${PLAN_ID}`);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  const card = page.locator('article.ops-match').filter({ hasText: match.label });
  await card.getByRole('spinbutton').first().fill('2');
  await card.getByRole('button', { name: 'Add characters (optional)' }).click();
  await chooseOption(page.getByRole('dialog').getByRole('combobox').first(), 'fox');
  await page.getByRole('dialog').getByRole('button', { name: 'Done', exact: true }).click();
  const filter = page.getByRole('combobox', { name: 'Find your matches' });
  await chooseOption(filter, other.player1Id!);
  await expect(card).toHaveCount(0);
  Object.assign(match, {
    status: 'complete',
    outcome: 'played',
    winnerId: match.player2Id,
    score1: 1,
    score2: 3,
    revision: match.revision + 1,
  });
  await page.waitForResponse((response) => response.url().includes('eventOps.snapshot'));
  await page.getByRole('button', { name: 'Clear player' }).press('Enter');
  await expect(card).toContainText('1 – 3');
  await expect(card.getByRole('button', { name: 'Add characters (optional)' })).toBeVisible();
  await card.getByRole('button', { name: 'Report a different score' }).click();
  await expect(card.getByRole('spinbutton').nth(0)).toHaveValue('1');
  await expect(card.getByRole('spinbutton').nth(1)).toHaveValue('3');
  expect(fixture.submissions).toEqual([]);
});

test('an authoritative report receipt replaces feedback from a completed score submission', async ({
  page,
}, testInfo) => {
  const fixture = await mockEvent(page, { role: 'player' });
  fixture.snapshot.settings.scoreReportingMode = 'approve_unless_disputed';
  const match = fixture.snapshot.matches.find((item) => item.status === 'complete')!;
  const other = fixture.snapshot.matches.find((item) => item.status === 'playing')!;
  const report = {
    id: 'completed-score-dispute',
    matchId: match.id,
    score1: 3,
    score2: 2,
    status: 'pending',
    isDispute: true,
  };
  await page.route('**/api/trpc/eventOps.reportScore*', async (route) => {
    const result = { result: { data: { ...report } } };
    await route.fulfill({
      json: new URL(route.request().url()).searchParams.has('batch') ? [result] : result,
    });
  });
  await page.goto(`/play/${PLAN_ID}`);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  await chooseOption(page.getByLabel('Match view', { exact: true }), 'matches');
  const card = page.locator('article.ops-match').filter({ hasText: match.label });
  await card.getByRole('button', { name: 'Report a different score' }).click();
  const scores = card.getByRole('spinbutton');
  await scores.nth(0).fill('3');
  await scores.nth(1).fill('2');
  await card.getByRole('button', { name: 'Send different score to TOs' }).click();
  const transient = card.getByText('Different score sent to the TOs for review.', { exact: false });
  await expect(transient).toBeVisible();
  fixture.responses['eventOps.myReports'] = [report];
  await expect(card).toContainText('Your report: 3 – 2 · Different score awaiting TO review');
  await expect(transient).toHaveCount(0);

  const filter = page.getByRole('combobox', { name: 'Find your matches' });
  await chooseOption(filter, other.player1Id!);
  await expect(card).toHaveCount(0);
  report.status = 'rejected';
  report.isDispute = false;
  await page.waitForResponse((response) => response.url().includes('eventOps.myReports'));
  await page.getByRole('button', { name: 'Clear player' }).press('Enter');
  await expect(card).toContainText('Your report: 3 – 2 · Rejected by a TO');
  await expect(card.getByText('awaiting TO review', { exact: false })).toHaveCount(0);
  await expect(transient).toHaveCount(0);
  await expect(scores).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Report a different score' })).toBeEnabled();
  expect(fixture.unexpected).toEqual([]);
  await ready(page);
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('reviewed-late-report.png') });
});

test('reloading a stale match keeps a reopened rejected report editable', async ({ page }) => {
  const fixture = await mockEvent(page, { role: 'player' });
  const match = fixture.snapshot.matches.find((item) => item.status === 'playing')!;
  fixture.responses['eventOps.myReports'] = [
    {
      id: 'rejected-open-score',
      matchId: match.id,
      score1: 2,
      score2: 1,
      status: 'rejected',
      isDispute: false,
    },
  ];
  await page.goto(`/play/${PLAN_ID}`);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  const card = page.locator('article.ops-match').filter({ hasText: match.label });
  const restart = card.getByRole('button', { name: 'Start a new report' });
  await restart.click();
  await card.getByRole('spinbutton').first().fill('3');
  match.revision++;
  const reload = card.getByRole('button', { name: 'Reload match' });
  await expect(reload).toBeVisible();
  await reload.click();
  await expect(restart).toHaveCount(0);
  await expect(card.getByRole('spinbutton').first()).toHaveValue('3');
  await card.getByRole('button', { name: /Submit score/ }).click();
  await expect
    .poll(() => fixture.submissions)
    .toMatchObject([{ matchId: match.id, expectedRevision: match.revision, score1: 3, score2: 0 }]);
  expect(fixture.unexpected).toEqual([]);
});

test('a reviewed dispute supersedes an earlier confirmation with a lost acknowledgement', async ({
  page,
}, testInfo) => {
  const fixture = await mockEvent(page, { role: 'player' });
  fixture.snapshot.settings.scoreReportingMode = 'approve_unless_disputed';
  const match = fixture.snapshot.matches.find((item) => item.status === 'complete')!;
  const other = fixture.snapshot.matches.find((item) => item.status === 'playing')!;
  type ReportInput = { requestId: string; score1: number; score2: number };
  type Receipt = ReportInput & {
    id: string;
    matchId: string;
    status: 'approved' | 'pending' | 'rejected';
    isDispute: boolean;
  };
  const inputs: ReportInput[] = [];
  const reports = new Map<string, Receipt>();
  let loseNextAcknowledgement = false;
  await page.route('**/api/trpc/eventOps.reportScore*', async (route) => {
    const body = JSON.parse(route.request().postData()!);
    const batch = new URL(route.request().url()).searchParams.has('batch');
    const input: ReportInput = batch ? body[0] : body;
    inputs.push(input);
    let report = reports.get(input.requestId);
    if (!report) {
      const isDispute = input.score1 !== match.score1 || input.score2 !== match.score2;
      report = {
        ...input,
        id: `receipt-${reports.size + 1}`,
        matchId: match.id,
        status: isDispute ? 'pending' : 'approved',
        isDispute,
      };
      reports.set(input.requestId, report);
    }
    if (loseNextAcknowledgement) {
      loseNextAcknowledgement = false;
      const error = {
        error: {
          message: 'Temporary reporting failure. Try again.',
          code: -32603,
          data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 },
        },
      };
      await route.fulfill({ status: 500, json: batch ? [error] : error });
      return;
    }
    // Keep the private read unchanged until this fixture delivers the acknowledgement.
    fixture.responses['eventOps.myReports'] = [report];
    const result = { result: { data: report } };
    await route.fulfill({ json: batch ? [result] : result });
  });

  await page.goto(`/play/${PLAN_ID}`);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  await chooseOption(page.getByLabel('Match view', { exact: true }), 'matches');
  const card = page.locator('article.ops-match').filter({ hasText: match.label });
  const confirm = card.getByRole('button', { name: 'Confirm recorded score' });
  const error = card.getByRole('alert');
  loseNextAcknowledgement = true;
  await confirm.click();
  await expect(error).toContainText('Temporary reporting failure');
  await confirm.click();
  await expect.poll(() => inputs.length).toBe(2);
  expect(inputs[1]).toEqual(inputs[0]);
  await expect(confirm).toBeEnabled();
  await expect(card).toContainText('Your report: 2 – 0 · Confirmed result');

  loseNextAcknowledgement = true;
  await confirm.click();
  await expect(error).toContainText('Temporary reporting failure');
  expect(inputs[2]!.requestId).not.toBe(inputs[1]!.requestId);
  await expect(card).toContainText('Your report: 2 – 0 · Confirmed result');
  await card.getByRole('button', { name: 'Report a different score' }).click();
  await card.getByRole('spinbutton').nth(1).fill('1');
  await card.getByRole('button', { name: 'Send different score to TOs' }).click();
  await expect(card).toContainText('Your report: 2 – 1 · Different score awaiting TO review');
  await expect(card.getByRole('status')).toHaveCount(1);
  const dispute = reports.get(inputs[3]!.requestId)!;
  const filter = page.getByRole('combobox', { name: 'Find your matches' });
  await chooseOption(filter, other.player1Id!);
  await expect(card).toHaveCount(0);
  dispute.status = 'rejected';
  dispute.isDispute = false;
  await page.waitForResponse((response) => response.url().includes('eventOps.myReports'));
  await page.getByRole('button', { name: 'Clear player' }).press('Enter');
  await expect(card).toContainText('Your report: 2 – 1 · Rejected by a TO');

  await confirm.click();
  await expect.poll(() => inputs.length).toBe(5);
  expect(inputs[4]!.requestId).not.toBe(inputs[2]!.requestId);
  await expect(card).toContainText('Your report: 2 – 0 · Confirmed result');
  await expect(card.getByText('Rejected by a TO', { exact: false })).toHaveCount(0);
  await expect(error).toHaveCount(0);
  expect(fixture.unexpected).toEqual([]);
  await ready(page);
  await card.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath('reconfirmed-after-lost-acknowledgement.png'),
  });
});

test('cold results links scroll after the public snapshot mounts', async ({ page }) => {
  let release!: () => void;
  const fixture = await mockEvent(page, {
    loading: new Promise<void>((resolve) => {
      release = resolve;
    }),
  });
  await page.goto(`/play/${PLAN_ID}#event-results`);
  await expect(page.getByRole('status')).toContainText('Loading your event');
  release();
  await expect(page.locator('#event-results')).toBeInViewport();
  await expect(page.getByRole('heading', { name: 'Recorded results' })).toBeInViewport();
  expect(fixture.unexpected).toEqual([]);
});

test('account expiry and replacement keep private reports, feedback and drafts isolated', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { role: 'player' });
  fixture.snapshot.settings.scoreReportingMode = 'approve_unless_disputed';
  const open = fixture.snapshot.matches.filter((match) => match.status === 'ready');
  const rejected = open[0]!;
  const submitted = open[1]!;
  const draft = open[2]!;
  const completed = fixture.snapshot.matches.find((match) => match.status === 'complete')!;
  fixture.responses['eventOps.myReports'] = [
    {
      id: 'private-report-A',
      matchId: rejected.id,
      status: 'rejected',
      score1: 2,
      score2: 1,
      isDispute: false,
    },
  ];
  fixture.responses['me.claims'] = [{ status: 'approved', playerName: 'Private profile A' }];
  let account: string | null = 'account-A';
  await page.route('**/api/auth/get-session', async (route) =>
    route.fulfill({
      json: account
        ? {
            user: {
              id: account,
              name: account,
              email: `${account}@example.test`,
              emailVerified: true,
              image: null,
              createdAt: '2026-10-04T00:00:00Z',
              updatedAt: '2026-10-04T00:00:00Z',
            },
            session: {
              id: account,
              userId: account,
              expiresAt: '2027-01-01T00:00:00Z',
              token: 'fixture-auth',
            },
          }
        : null,
    }),
  );
  await page.goto(`/play/${PLAN_ID}`);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  await chooseOption(page.getByLabel('Match view', { exact: true }), 'matches');
  const rejectedCard = page.locator('article.ops-match').filter({ hasText: rejected.label });
  const submittedCard = page.locator('article.ops-match').filter({ hasText: submitted.label });
  const draftCard = page.locator('article.ops-match').filter({ hasText: draft.label });
  const completedCard = page.locator('article.ops-match').filter({ hasText: completed.label });
  await expect(page.getByText('Private profile A', { exact: true })).toBeVisible();
  await expect(rejectedCard).toContainText('Your report: 2 – 1');
  await submittedCard.getByRole('spinbutton').nth(0).fill('2');
  await submittedCard.getByRole('button', { name: 'Confirm result', exact: true }).click();
  await expect(submittedCard).toContainText('Score submitted for TO approval');
  await draftCard.getByRole('spinbutton').nth(0).fill('3');
  await draftCard.getByRole('button', { name: 'Add characters (optional)' }).click();
  await chooseOption(page.getByRole('dialog').getByRole('combobox').first(), 'fox');
  await page.getByRole('dialog').getByRole('button', { name: 'Done', exact: true }).click();
  await expect(draftCard.getByRole('button', { name: 'Edit characters (1)' })).toBeVisible();
  await completedCard.getByRole('button', { name: 'Add characters (optional)' }).click();
  await chooseOption(page.getByRole('dialog').getByRole('combobox').first(), 'kirby');
  await page.getByRole('dialog').getByRole('button', { name: 'Done', exact: true }).click();
  await completedCard.getByRole('button', { name: 'Confirm recorded score', exact: true }).click();
  await expect(completedCard).toContainText('your score agrees');
  expect(
    fixture.submissions.find((submission) => submission.matchId === completed.id),
  ).toMatchObject({
    characterPicks: [{ playerId: completed.player1Id, characters: ['kirby'] }],
  });
  account = null;
  await page.clock.setFixedTime(new Date('2026-10-04T00:00:10Z'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(page.getByText('Private profile A', { exact: true })).toHaveCount(0);
  await expect(rejectedCard.getByText('Your report:', { exact: false })).toHaveCount(0);
  await expect(completedCard.getByText('your score agrees', { exact: false })).toHaveCount(0);
  account = 'account-B';
  fixture.responses['eventOps.myReports'] = [];
  fixture.responses['me.claims'] = [];
  await page.clock.setFixedTime(new Date('2026-10-04T00:00:20Z'));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('link', { name: 'account-B', exact: true })).toBeVisible();
  await expect(submittedCard.getByRole('spinbutton').nth(0)).toHaveValue('0');
  await expect(draftCard.getByRole('spinbutton').nth(0)).toHaveValue('0');
  await expect(draftCard.getByRole('button', { name: 'Add characters (optional)' })).toBeVisible();
  await expect(
    submittedCard.getByText('Score submitted for TO approval', { exact: false }),
  ).toHaveCount(0);
  await expect(rejectedCard.getByRole('spinbutton')).toHaveCount(2);
  await expect(page.getByText('Private profile A', { exact: true })).toHaveCount(0);
  await expect(completedCard.getByText('your score agrees', { exact: false })).toHaveCount(0);
  expect(fixture.unexpected).toEqual([]);
});

test('switching between guest and account reporting clears the previous draft', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { role: 'player' });
  fixture.responses['eventOps.guests.redeem'] = {
    sessionToken: 'saved-venue-pass'.repeat(3),
    expiresAt: null,
  };
  fixture.responses['eventOps.guests.matches'] = { ...fixture.snapshot, reports: [] };
  await page.goto(`/play/${PLAN_ID}#token=venue-invitation`);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  await expect(page.getByText('Reporting with your venue guest pass.')).toBeVisible();
  const match = fixture.snapshot.matches.find((item) => item.status === 'playing')!;
  const card = page.locator('article.ops-match').filter({ hasText: match.label });
  const scores = card.getByRole('spinbutton');
  await scores.nth(0).fill('2');
  await scores.nth(1).fill('1');
  await expect(page.getByRole('button', { name: 'Reporting access' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Use signed-in reporting' }).click();
  await expect(scores.nth(0)).toHaveValue('0');
  await expect(scores.nth(1)).toHaveValue('0');
  await scores.nth(0).fill('3');
  await page.getByRole('button', { name: 'Use venue guest pass' }).click();
  await expect(scores.nth(0)).toHaveValue('0');
  await expect(scores.nth(1)).toHaveValue('0');
  expect(fixture.submissions).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});

test('guest permission polling failure disables writes without switching to the signed-in account', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { role: 'player' });
  fixture.responses['eventOps.guests.redeem'] = {
    sessionToken: 'saved-venue-pass'.repeat(3),
    expiresAt: null,
  };
  fixture.responses['eventOps.guests.matches'] = { ...fixture.snapshot, reports: [] };
  let interrupted = false;
  await page.route('**/api/trpc/eventOps.guests.matches*', async (route) => {
    if (!interrupted) return route.fallback();
    const error = {
      error: {
        message: 'Guest connection interrupted',
        code: -32603,
        data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 },
      },
    };
    await route.fulfill({
      status: 500,
      json: new URL(route.request().url()).searchParams.has('batch') ? [error] : error,
    });
  });
  await page.goto(`/play/${PLAN_ID}#token=venue-invitation`);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  await expect(
    page.getByText('Reporting with your venue guest pass.', { exact: true }),
  ).toBeVisible();
  const card = page.locator('article.ops-match').first();
  await card.getByRole('spinbutton').nth(0).fill('2');
  interrupted = true;
  const interruption = page.getByText('Reporting connection interrupted.', { exact: false });
  await expect(interruption).toHaveCount(1);
  await expect(interruption).toContainText('Your pass and score draft are kept.');
  await expect(card.getByText('Your score draft is kept', { exact: false })).toHaveCount(0);
  await expect(card.getByRole('spinbutton')).toHaveCount(0);
  await expect(
    page.getByText('Reporting with your venue guest pass.', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText('Reporting with your signed-in account.', { exact: true }),
  ).toHaveCount(0);
  interrupted = false;
  await expect(card.getByRole('spinbutton').nth(0)).toHaveValue('2');
  expect(fixture.unexpected).toEqual([]);
});

for (const durablePass of [false, true])
  test(`${durablePass ? 'durable guest pass' : 'anonymous viewer'} skips old announcements before and after expiry`, async ({
    page,
  }) => {
    const fixture = await mockEvent(page);
    Object.assign(fixture.snapshot, {
      announcements: [
        {
          id: 'timed-announcement',
          message: 'Timed venue announcement',
          expiresAt: '2026-10-04T00:00:30Z',
        },
      ],
    });
    if (durablePass) {
      const session = { sessionToken: 'durable-fixture-pass'.repeat(3), expiresAt: null };
      fixture.responses['eventOps.guests.matches'] = { ...fixture.snapshot, reports: [] };
      await page.addInitScript(
        ({ planId, session }) =>
          localStorage.setItem(`nemesis:guest:${planId}`, JSON.stringify(session)),
        { planId: PLAN_ID, session },
      );
    }
    await page.goto(`/play/${PLAN_ID}`);
    await expect(page.getByRole('region', { name: 'Your next match' })).toBeVisible();
    await expect(page.getByText('Timed venue announcement', { exact: true })).toHaveCount(0);
    if (durablePass) {
      await page.getByRole('tab', { name: 'Matches', exact: true }).click();
      await expect(page.locator('.guest-pass-expiry')).toContainText('valid until revoked');
    }
    await page.clock.setFixedTime(new Date('2026-10-04T00:01:00Z'));
    await expect(page.getByText('Timed venue announcement', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('complementary', { name: 'Announcements' })).toHaveCount(0);
    expect(fixture.unexpected).toEqual([]);
  });

for (const drawn of [false, true])
  test(`native ${drawn ? 'published' : 'pending'} brackets ignore legacy Challonge links`, async ({
    page,
  }) => {
    const fixture = await mockEvent(page, { bracket: drawn });
    Object.assign(fixture.snapshot, {
      brackets: [{ division: 'upper', stage: 'main', slug: 'stale-external-draw' }],
    });
    await page.goto(`/play/${PLAN_ID}`);
    await page.getByRole('tab', { name: 'Brackets', exact: true }).click();
    if (drawn) {
      await expect(page.locator('.event-brackets')).toContainText('Semi-final A');
      await expect(page.locator('#event-brackets')).not.toContainText('Brackets will appear here');
    } else {
      await expect(page.locator('#event-brackets')).toContainText(
        'Brackets will appear here when the organisers publish the draw.',
      );
      await expect(page.locator('#event-brackets .event-bracket-match')).toHaveCount(0);
    }
    await expect(page.locator('a[href*="challonge.com"]')).toHaveCount(0);
    expect(fixture.unexpected).toEqual([]);
  });

for (const role of [undefined, 'player'] as const)
  test(`${role ?? 'anonymous'} empty phone hub explains the schedule before offering filters`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const fixture = await mockEvent(page, { role });
    fixture.snapshot.matches.length = 0;
    fixture.snapshot.stationQueues.length = 0;
    fixture.snapshot.poolRounds.length = 0;
    await page.goto(`/play/${PLAN_ID}`);
    const notice = page.getByText('No matches in this view yet.', { exact: false });
    await expect(notice).toBeVisible();
    await expect(notice).toBeInViewport();
    await expect(page.getByRole('combobox')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Submit score|start match/ })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Pool station queues' })).toHaveCount(0);
    await expect(page.getByRole('progressbar', { name: 'Sets completed' })).toHaveCount(0);
    for (const section of ['Pools', 'Brackets', 'Results', 'What next']) {
      await page.getByRole('region', { name: section, exact: true }).scrollIntoViewIfNeeded();
      await expect(page.getByRole('region', { name: section, exact: true })).toBeInViewport();
    }
    expect(fixture.unexpected).toEqual([]);
  });

test('signed-in visitors without reporting access get one account notice and one guest action', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { role: 'player' });
  fixture.snapshot.settings.playerReports = false;
  await page.goto(`/play/${PLAN_ID}#my-matches`);
  const matches = page.getByRole('region', { name: 'Find my matches and report scores' });
  await expect(
    matches.getByText('Signed-in reporting is off for this event.', { exact: false }),
  ).toHaveCount(1);
  await expect(matches.getByText(/scan a guest reporting QR or ask a TO/)).toHaveCount(1);
  await expect(matches.getByRole('spinbutton')).toHaveCount(0);
  expect(fixture.unexpected).toEqual([]);
});

for (const theme of ['dark', 'light'] as const)
  for (const width of [390, 1440])
    test(`${theme} ${width}px read-only matches explain guest reporting once`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
      const fixture = await mockEvent(page);
      fixture.snapshot.settings.scoreReportingMode = 'approve_unless_disputed';
      const completed = fixture.snapshot.matches
        .filter(
          (match) =>
            match.division === 'upper' && match.poolIndex === 0 && match.status === 'ready',
        )
        .slice(0, 2);
      for (const match of completed)
        Object.assign(match, {
          status: 'complete',
          outcome: 'played',
          winnerId: match.player1Id,
          score1: 2,
          score2: 0,
        });
      Object.assign(completed[0]!, { pendingDisputeCount: 1 });
      await page.goto(`/play/${PLAN_ID}?pool=upper%3A0#my-matches`);
      const matches = page.getByRole('region', { name: 'Find my matches and report scores' });
      await chooseOption(matches.getByRole('combobox', { name: 'Match view' }), 'matches');
      const open = matches.locator('article.ops-match-ready, article.ops-match-playing');
      const recorded = matches.locator('article.ops-match-complete');
      await expect.poll(() => open.count()).toBeGreaterThan(1);
      await expect.poll(() => recorded.count()).toBeGreaterThan(1);
      await expect(
        open.getByText('Alex with a long tournament alias', { exact: false }).first(),
      ).toBeVisible();
      await expect(recorded.first()).toContainText(/\d+ [–-] \d+/);
      await expect(
        recorded.getByText('A different score has been reported.', { exact: false }),
      ).toHaveCount(1);
      await matches.getByRole('button', { name: /Match filters/ }).press('Enter');
      await page.getByRole('tab', { name: 'Matches', exact: true }).press('Enter');
      await ready(page);
      const access = matches.getByText(/scan a guest reporting QR or ask a TO/);
      const firstMatchName = open.first().getByRole('heading', { level: 3 });
      await expect(access).toBeInViewport({ ratio: 1 });
      await expect(firstMatchName).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: testInfo.outputPath('filtered-entry.png') });
      await open.first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath('open-matches.png') });
      await recorded.first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath('recorded-matches.png') });
      await page.getByRole('tab', { name: 'Matches', exact: true }).press('Enter');

      await expect(access).toHaveCount(1);
      await expect(matches.getByRole('heading', { name: /report a score/i })).toHaveCount(0);
      await expect(
        open.getByText('Scan a guest reporting QR to start matches and report scores.'),
      ).toHaveCount(0);
      await expect(
        recorded.getByText('Use your current event QR pass', { exact: false }),
      ).toHaveCount(0);
      await expect(recorded.getByText('You can confirm this score', { exact: false })).toHaveCount(
        0,
      );
      await expect(
        matches.getByRole('button', {
          name: /Confirm recorded score|Report a different score|Submit score/,
        }),
      ).toHaveCount(0);
      await expect(matches.getByRole('spinbutton')).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      expect(
        (
          await new AxeBuilder({ page })
            .include('.player-event-hub')
            .withTags(['wcag2a', 'wcag2aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
      expect(fixture.unexpected).toEqual([]);
    });
