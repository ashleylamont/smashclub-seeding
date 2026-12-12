import { expect, test } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { mockEvent, PLAN_ID, ready } from './fixtures';

for (const width of [390, 1440])
  test(`${width}px focused player follows published finals while other pools remain active, then clears the player`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const fixture = await mockEvent(page, { bracket: true, role: 'player' });
    const player = fixture.snapshot.nativeBrackets[0]!.entrantIds[0]!;
    const ownPool = fixture.snapshot.matches.find(
      (match) =>
        match.stage === 'group' && (match.player1Id === player || match.player2Id === player),
    )!;
    for (const match of fixture.snapshot.matches)
      if (
        match.stage === 'group' &&
        match.division === ownPool.division &&
        match.poolIndex === ownPool.poolIndex
      )
        Object.assign(match, {
          status: 'complete',
          score1: 2,
          score2: 0,
          winnerId: match.player1Id,
        });
    const completed = new Set(
      fixture.snapshot.matches
        .filter((match) => match.status === 'complete')
        .map((match) => match.id),
    );
    for (const queue of fixture.snapshot.stationQueues) {
      if (queue.currentMatchId && completed.has(queue.currentMatchId))
        Object.assign(queue, { currentMatchId: null });
      if (queue.nextMatchId && completed.has(queue.nextMatchId))
        Object.assign(queue, { nextMatchId: null });
      queue.upcoming = queue.upcoming.filter((item) => !completed.has(item.matchId));
    }
    for (const station of fixture.snapshot.stations)
      if (station.currentMatchId && completed.has(station.currentMatchId))
        Object.assign(station, { currentMatchId: null, status: 'free' });
    const otherPool = fixture.snapshot.matches.find(
      (match) => match.stage === 'group' && match.poolIndex !== ownPool.poolIndex,
    )!;
    otherPool.status = 'ready';
    await page.goto(
      `/play/${PLAN_ID}?player=${player}&pool=${ownPool.division}%3A${ownPool.poolIndex}`,
    );
    await expect(page.getByRole('combobox', { name: 'Find your matches' })).toHaveAttribute(
      'data-value',
      player,
    );
    await expect(page.getByText('Other pool sets are still in progress.')).toBeVisible();
    const nav = page.getByRole('tablist', { name: 'Event Night sections' });
    await expect(nav.getByRole('tab', { selected: true })).toHaveText('Brackets');
    await expect(nav.getByRole('tab')).toHaveText(['Pools', 'Brackets', 'Matches', 'Results']);
    await expect(page.locator('#event-pools .event-pool')).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Your bracket path' })).toBeVisible();
    await expect(page.locator('.player-bracket-path')).toContainText('Championship final');
    await expect(page.locator('.player-bracket-path li > strong')).not.toContainText([
      'Semi-final B',
    ]);
    await expect(page.locator('#event-brackets .event-bracket-match:visible')).toHaveCount(0);
    await page.getByRole('button', { name: 'Full draw & bracket standings' }).click();
    await expect(page.locator('#event-brackets .event-bracket-match')).toHaveCount(3);
    await expect(page.locator('#event-brackets')).toContainText('Winner of Semi-final B');
    await page.getByRole('button', { name: 'Full draw & bracket standings' }).click();
    await page.getByRole('tab', { name: 'Matches', exact: true }).click();
    // Pool context survives, but the selected player's assigned finals still appear.
    await expect(
      page
        .locator('article.ops-match')
        .filter({ has: page.locator('.ops-match-meta').filter({ hasText: 'Championship final' }) }),
    ).toBeVisible();
    await expect(page.getByLabel('Your pool')).toHaveAttribute(
      'data-value',
      `${ownPool.division}:${ownPool.poolIndex}`,
    );
    await ready(page);
    expect(
      (
        await new AxeBuilder({ page })
          .include('.player-event-hub')
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
          .analyze()
      ).violations,
    ).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: testInfo.outputPath(`focused-finals-${width}.png`),
      fullPage: true,
    });
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Find your matches' })).toHaveAttribute(
      'data-value',
      player,
    );
    await page.getByRole('button', { name: 'Clear player' }).press('Enter');
    await expect(page.getByLabel('Your pool')).toHaveAttribute('data-value', '');
    await expect(page.locator('#event-pools .event-pool')).toHaveCount(
      new Set(
        fixture.snapshot.matches
          .filter((match) => match.stage === 'group')
          .map((match) => `${match.division}:${match.poolIndex}`),
      ).size,
    );
    await expect(page.locator('#event-brackets .event-bracket-match')).toHaveCount(3);
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Find your matches' })).toHaveAttribute(
      'data-value',
      '',
    );
    expect(fixture.unexpected).toEqual([]);
  });

test('stored doubles member focuses the public team, and closed events retain history without a next-match call', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { bracket: true });
  const team = fixture.snapshot.nativeBrackets[0]!.entrantIds[0]!;
  for (const match of fixture.snapshot.matches) {
    if (match.player1Id === team)
      Object.assign(match, { player1MemberIds: ['member-one', 'member-two'] });
    if (match.player2Id === team)
      Object.assign(match, { player2MemberIds: ['member-one', 'member-two'] });
  }
  Object.assign(
    fixture.snapshot.entrants.find((entrant) => entrant.id === team)!,
    { memberPlayerIds: ['member-one', 'member-two'] },
  );
  Object.assign(fixture.snapshot.plan, { status: 'cancelled' });
  await page.addInitScript(
    ({ planId }) => localStorage.setItem(`nemesis:player-filter:${planId}`, 'member-one'),
    { planId: PLAN_ID },
  );
  await page.goto(`/play/${PLAN_ID}`);
  await expect(page.getByRole('combobox', { name: 'Find your matches' })).toHaveAttribute(
    'data-value',
    team,
  );
  await expect(page.getByRole('region', { name: 'Your progress' })).toContainText(
    'This event is closed',
  );
  await expect(page.getByRole('button', { name: 'Report score' })).toHaveCount(0);
  await expect(page.getByRole('tab', { selected: true })).toHaveText('Brackets');
  await page.getByRole('tab', { name: 'Pools', exact: true }).click();
  const schedule = page.getByRole('region', { name: 'Pool schedule', exact: true });
  await expect(
    schedule.getByRole('button', { name: 'Pool schedule history', exact: true }),
  ).toBeVisible();
  await expect(page.locator('#pool-station-queues')).toHaveCount(0);
  await expect(page.locator('article.ops-match input')).toHaveCount(0);
  expect(fixture.unexpected).toEqual([]);
});

test('a removed player clears the picker, reappears on polling, and respects explicit clearing', async ({
  page,
}) => {
  const fixture = await mockEvent(page);
  const originalMatches = [...fixture.snapshot.matches];
  const player = originalMatches[0]!.player1Id!;
  const withoutPlayer = originalMatches.filter(
    (match) => match.player1Id !== player && match.player2Id !== player,
  );
  await page.addInitScript(
    ({ planId, player }) => {
      if (sessionStorage.getItem('fixture-player-initialised')) return;
      localStorage.setItem(`nemesis:player-filter:${planId}`, player);
      sessionStorage.setItem('fixture-player-initialised', 'yes');
    },
    { planId: PLAN_ID, player },
  );
  await page.goto(`/play/${PLAN_ID}?player=${player}`);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Find your matches' })).toHaveAttribute(
    'data-value',
    player,
  );
  await expect(page.getByLabel('Match view', { exact: true })).toHaveAttribute(
    'data-value',
    'mine',
  );
  fixture.snapshot.matches = withoutPlayer;
  await expect(page.getByRole('combobox', { name: 'Find your matches' })).toHaveAttribute(
    'data-value',
    '',
  );
  await expect(page.getByLabel('Match view', { exact: true })).toHaveAttribute(
    'data-value',
    'matches',
  );
  await expect(
    page.getByText('That player is not in the current draw.', { exact: false }),
  ).toBeVisible();
  expect(await page.locator('article.ops-match').count()).toBeGreaterThan(0);
  expect(new URL(page.url()).searchParams.get('player')).toBe(player);
  expect(
    await page.evaluate(
      (planId) => localStorage.getItem(`nemesis:player-filter:${planId}`),
      PLAN_ID,
    ),
  ).toBe(player);
  fixture.snapshot.matches = originalMatches;
  await expect(page.getByRole('combobox', { name: 'Find your matches' })).toHaveAttribute(
    'data-value',
    player,
  );
  await expect(page.getByLabel('Match view', { exact: true })).toHaveAttribute(
    'data-value',
    'mine',
  );
  // The printed selection stays active until the attendee clears it.
  fixture.snapshot.matches = withoutPlayer;
  await expect(page.getByRole('combobox', { name: 'Find your matches' })).toHaveAttribute(
    'data-value',
    '',
  );
  await page.getByRole('button', { name: 'Clear player' }).press('Enter');
  expect(new URL(page.url()).searchParams.has('player')).toBe(false);
  expect(
    await page.evaluate(
      (planId) => localStorage.getItem(`nemesis:player-filter:${planId}`),
      PLAN_ID,
    ),
  ).toBe('');
  fixture.snapshot.matches = originalMatches;
  await expect(page.locator('#event-pools .event-pool')).toHaveCount(
    new Set(
      originalMatches
        .filter((match) => match.stage === 'group')
        .map((match) => `${match.division}:${match.poolIndex}`),
    ).size,
  );
  await expect(page.getByRole('combobox', { name: 'Find your matches' })).toHaveAttribute(
    'data-value',
    '',
  );
  await expect(page.getByLabel('Match view', { exact: true })).toHaveAttribute(
    'data-value',
    'matches',
  );
  await expect(
    page.getByText('That player is not in the current draw.', { exact: false }),
  ).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Find your matches' })).toHaveAttribute(
    'data-value',
    '',
  );
  expect(fixture.unexpected).toEqual([]);
});
