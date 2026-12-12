import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { chooseOption, chooseScore } from '../test-support/controls';
import { mockEvent, PLAN_ID, ready } from './fixtures';

const cases = [
  { theme: 'dark', width: 390, status: 'Playing now' },
  { theme: 'light', width: 390, status: 'Called' },
  { theme: 'dark', width: 1440, status: 'Play next' },
  { theme: 'light', width: 1440, status: 'Playing now' },
] as const;

test('match shortcut skips an earlier ready row whose opponent is unresolved', async ({ page }) => {
  const fixture = await mockEvent(page, { role: 'player', idle: true });
  Object.assign(fixture.snapshot.settings, { scoreReportingMode: 'first_report' });
  fixture.snapshot.stationQueues = [];
  const matchIndex = fixture.snapshot.matches.findIndex((item) => item.stationId);
  const match = fixture.snapshot.matches[matchIndex]!;
  const unresolved = Object.assign(
    { ...match },
    {
      id: 'unresolved-ready-match',
      stationId: null,
      player2Id: null,
      player2Name: null,
      label: 'Unresolved ready pairing',
    },
  );
  fixture.snapshot.matches.splice(matchIndex, 0, unresolved);

  await page.goto(`/play/${PLAN_ID}?player=${match.player1Id}`);
  const progress = page.getByRole('region', { name: 'Your progress' });
  await expect(progress).toContainText(
    match.label.replace(/^upper Pool /, 'Upper · Pool ').replace(/^lower Pool /, 'Lower · Pool '),
  );
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  await expect(page.locator('article.ops-match').first()).toContainText(unresolved.label);
  const shortcut = page.locator('#my-matches').getByRole('button', { name: 'Report score' });
  await shortcut.press('Enter');
  const form = page.getByRole('dialog', { name: 'Submit match' });
  await expect(form).toContainText(
    match.label.replace(/^upper Pool /, 'Upper · Pool ').replace(/^lower Pool /, 'Lower · Pool '),
  );
  await expect(form).not.toContainText(unresolved.label);
  await expect(form.getByRole('group', { name: 'Who won?' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(shortcut).toBeFocused();
  expect(fixture.starts).toEqual([]);
  expect(fixture.submissions).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});

for (const { theme, width, status } of cases) {
  test(`${theme} ${width}px ticket reports the ${status} pairing without losing drafts`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.emulateMedia({ reducedMotion: width === 390 ? 'reduce' : 'no-preference' });
    await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
    const fixture = await mockEvent(page, { role: 'player' });
    Object.assign(fixture.snapshot.settings, { scoreReportingMode: 'first_report' });
    const match = fixture.snapshot.matches.find((item) => item.status === 'playing')!;
    match.player2Name = 'Chrom with an exceptionally long tournament alias';
    const station = fixture.snapshot.stations.find((item) => item.id === match.stationId)!;
    const queue = fixture.snapshot.stationQueues.find((item) => item.stationId === station.id)!;
    if (status === 'Called') {
      Object.assign(fixture.snapshot, {
        callSnapshotVersion: 1,
        sharedDispatch: { capacity: 4, active: 1, overCapacity: 0 },
      });
      Object.assign(match, { called: true, started: false, callSequence: 1 });
    } else if (status === 'Play next') {
      Object.assign(match, { status: 'ready', stationId: null, started: false });
      Object.assign(station, { currentMatchId: null, status: 'free' });
      Object.assign(queue, { currentMatchId: null, nextMatchId: match.id });
    }

    await page.goto(`/play/${PLAN_ID}?player=${match.player1Id}`);
    await page.getByRole('tab', { name: 'Matches', exact: true }).click();
    const matches = page.getByRole('region', { name: 'Find my matches and report scores' });
    const cards = matches.locator('article.ops-match');
    const opponent = page.getByRole('heading', {
      name: `${match.player1Name} vs ${match.player2Name}`,
    });
    const card = cards.filter({ has: opponent });
    const score = card.getByRole('button', { name: '2–0', exact: true });
    const ticket = page.getByRole('region', { name: 'Your next match' });
    const shortcut = ticket.getByRole('button', { name: 'Report score' });
    await expect(ticket).toContainText(match.player2Name);
    await expect(card).toContainText(
      `${status === 'Called' ? 'Playing now' : status} · ${station.name}`,
    );
    const view = matches.getByRole('combobox', { name: 'Match view' });
    await matches.getByRole('button', { name: 'Match filters' }).click();
    if (status === 'Play next') {
      await chooseOption(view, 'results');
      await expect(card).toHaveCount(0);
    } else {
      await chooseScore(card, 0, '2–0');
      await chooseScore(cards.nth(1), 1, '2–1');
    }
    await ready(page);
    await expect(shortcut).toBeVisible();
    if (theme === 'light' && width === 1440) {
      await shortcut.click();
    } else {
      await shortcut.focus();
      await page.keyboard.press('Enter');
    }
    const form = width === 390 ? ticket : page.getByRole('dialog', { name: 'Submit match' });
    const winner = form.getByRole('group', { name: 'Who won?' });
    await expect(winner.getByRole('button').last()).toContainText(match.player2Name);
    await expect(winner).toBeInViewport();
    if (width === 390) {
      await expect(shortcut).toHaveAttribute('aria-expanded', 'true');
      await shortcut.press('Enter');
    } else {
      await page.keyboard.press('Escape');
    }
    await expect(shortcut).toBeFocused();
    await expect(view).toHaveAttribute('data-value', status === 'Play next' ? 'results' : 'mine');
    await expect(ticket.getByRole('combobox', { name: 'Find your matches' })).toHaveAttribute(
      'data-value',
      match.player1Id!,
    );
    if (status !== 'Play next') {
      await expect(score).toHaveAttribute('aria-pressed', 'true');
      await expect(cards.nth(1).getByRole('button', { name: '2–1', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    }
    await page.screenshot({ path: testInfo.outputPath(`match-shortcut-${theme}-${width}.png`) });
    await shortcut.press('Enter');
    await winner.getByRole('button').last().focus();
    await expect(winner.getByRole('button').last()).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(
      (
        await new AxeBuilder({ page })
          .include(width === 390 ? '.player-event-hub' : '[role=dialog]')
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
          .analyze()
      ).violations,
    ).toEqual([]);
    expect(fixture.submissions).toEqual([]);
    expect(fixture.starts).toEqual([]);
    expect(fixture.unexpected).toEqual([]);
  });
}

for (const [width, theme] of [
  [390, 'dark'],
  [1440, 'light'],
] as const) {
  test(`pool pairings preserve published rest rounds and lead to the right scorecard at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 850 });
    await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
    const fixture = await mockEvent(page, { role: 'player' });
    const { snapshot } = fixture;
    Object.assign(snapshot.settings, { scoreReportingMode: 'first_report' });
    const playing = snapshot.matches.find((m) => m.status === 'playing')!;
    const id = playing.player1Id!;
    const rounds = snapshot.poolRounds.find(
      (p) => p.poolKey === `${playing.division}:${playing.poolIndex}`,
    )!.rounds;
    const rest = rounds.find((r) => r.restingPlayerIds.includes(id))!;
    await page.goto(`/play/${PLAN_ID}?player=${id}`);
    const steps = page.getByRole('navigation', { name: 'Browse pool pairings' });
    const live = steps.locator('[aria-current=step]');
    await expect(live).toContainText(playing.player2Name!);
    await expect(live).toContainText('Live');
    await expect(
      steps.getByRole('button', { name: new RegExp(`R${rest.round} Rest`) }),
    ).toBeDisabled();
    await ready(page);
    await page.screenshot({ path: info.outputPath('pool-steps.png') });
    await live.press('Enter');
    await expect(page.getByRole('tab', { name: 'Matches', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    const card = page.locator(`.pool-score-selection [data-player-match-id="${playing.id}"]`);
    await expect(card).toBeFocused();
    await expect(card).toBeInViewport();
    await chooseScore(card, 1, '2–1');
    await page.getByRole('tab', { name: 'Pools', exact: true }).click();
    await live.press('Enter');
    await expect(card.getByRole('button', { name: '2–1', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(fixture.unexpected).toEqual([]);
  });
}

test('a signed-out player can reach reporting instructions from a live pool match', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await mockEvent(page);
  Object.assign(fixture.snapshot.settings, { scoreReportingMode: 'first_report' });
  const match = fixture.snapshot.matches.find((item) => item.status === 'playing')!;
  await page.goto(`/play/${PLAN_ID}?player=${match.player1Id}`);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  const card = page.locator(`.pool-score-selection [data-player-match-id="${match.id}"]`);
  const action = card.getByRole('button', { name: 'Report score', exact: true });
  await action.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Submit match' });
  await expect(dialog).toContainText(match.player2Name!);
  await expect(dialog.getByRole('link', { name: 'Sign in to report' })).toBeVisible();
  await expect(dialog.getByRole('group', { name: 'Who won?' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(action).toBeFocused();
  expect(fixture.submissions).toEqual([]);
  expect(fixture.starts).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});
