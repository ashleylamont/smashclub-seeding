import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { mockEvent, PLAN_ID, ready } from './fixtures';

const evenSide = {
  probabilityBps: 5000,
  picks: 0,
  stakedTenths: 0,
  returnsTenths: { 1: 19, 3: 53 },
};
const evenMarket = { revision: 0, seedBps: 5000, source: 'even', sides: [evenSide, evenSide] };

const names = [
  'DragonKnightWithAnUnusuallyLongTournamentAlias',
  'Isabelle with a long tournament alias',
];

for (const theme of ['dark', 'light'] as const) {
  for (const width of [390, 1440]) {
    test(`Crowd Picks wraps aliases and announces results in ${theme} at ${width}px`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
      const fixture = await mockEvent(page, { role: 'player' });
      fixture.responses['eventOps.snapshot'] = { ...fixture.snapshot, crowdPicksRehearsal: true };
      const pairing = {
        matchId: crypto.randomUUID(),
        player1: { id: crypto.randomUUID(), name: names[0] },
        player2: { id: crypto.randomUUID(), name: names[1] },
        canPick: true,
        ownPick: null as string | null,
        winnerId: null as string | null,
        closedAt: null as number | null,
        status: 'open',
        market: evenMarket,
      };
      const tally = { decided: 0, correct: 0 };
      fixture.queryResponses.set('eventOps.crowdPicks.view', () => ({
        featured: [pairing],
        tally,
      }));
      const attempts: unknown[] = [];
      fixture.mutationResponses.set('eventOps.crowdPicks.pick', (input) => {
        attempts.push(input);
        pairing.canPick = false;
        pairing.ownPick = pairing.player1.id;
        return null;
      });
      await page.goto(`/play/${PLAN_ID}`);
      await page.getByRole('tab', { name: 'Crowd Picks', exact: true }).click();
      const card = page.getByRole('region', { name: 'Crowd Picks' });
      const first = card.getByRole('button', { name: names[0] });
      await expect(first).toBeVisible();
      await ready(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      expect((await first.boundingBox())!.height).toBeGreaterThanOrEqual(width === 390 ? 44 : 36);
      expect(
        (
          await new AxeBuilder({ page })
            .include('.player-event-hub')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
      await page.screenshot({ path: info.outputPath('open.png'), fullPage: true });
      await first.focus();
      await page.keyboard.press('Enter');
      await expect(card.getByRole('status')).toContainText(`Pick saved for ${names[0]}`);
      expect(attempts).toEqual([
        expect.objectContaining({
          planId: PLAN_ID,
          matchId: pairing.matchId,
          entrantId: pairing.player1.id,
          requestId: expect.any(String),
        }),
      ]);
      pairing.status = 'locked';
      pairing.closedAt = Date.now();
      await expect(card.getByRole('status')).toContainText('Picks closed');
      pairing.status = 'settled';
      pairing.winnerId = pairing.player1.id;
      tally.decided = tally.correct = 1;
      await expect(card.getByRole('status')).toContainText('1 of 1 correct');
      await page.screenshot({ path: info.outputPath('settled.png'), fullPage: true });
      expect(fixture.unexpected).toEqual([]);
    });
  }
}

test('the phone card offers a retry when its first private read fails', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await mockEvent(page, { role: 'player' });
  fixture.responses['eventOps.snapshot'] = { ...fixture.snapshot, crowdPicksRehearsal: true };
  const procedure = 'eventOps.crowdPicks.view';
  fixture.queryFailures.set(procedure, 'Private query interrupted');
  fixture.queryResponses.set(procedure, () => ({
    featured: [
      {
        matchId: crypto.randomUUID(),
        player1: { id: crypto.randomUUID(), name: names[0] },
        player2: { id: crypto.randomUUID(), name: names[1] },
        canPick: true,
        ownPick: null,
        winnerId: null,
        closedAt: null,
        status: 'open',
        market: evenMarket,
      },
    ],
    tally: { decided: 0, correct: 0 },
  }));
  await page.goto(`/play/${PLAN_ID}`);
  await page.getByRole('tab', { name: 'Crowd Picks', exact: true }).click();
  const card = page.getByRole('region', { name: 'Crowd Picks' });
  await expect(card.getByRole('status')).toContainText('Crowd Picks updates interrupted.');
  fixture.queryFailures.delete(procedure);
  await card.getByRole('button', { name: 'Retry' }).click();
  await expect(card.getByRole('button', { name: names[0] })).toBeEnabled();
});

test('an entrant can follow the odds and sees why they cannot pick their own set', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { role: 'player' });
  fixture.responses['eventOps.snapshot'] = { ...fixture.snapshot, crowdPicksRehearsal: true };
  fixture.responses['eventOps.crowdPicks.view'] = {
    featured: [
      {
        matchId: crypto.randomUUID(),
        player1: { id: crypto.randomUUID(), name: names[0] },
        player2: { id: crypto.randomUUID(), name: names[1] },
        canPick: false,
        isEntrant: true,
        ownPick: null,
        winnerId: null,
        closedAt: null,
        status: 'open',
        market: evenMarket,
      },
    ],
    tally: { correct: 0, decided: 0 },
  };
  await page.goto(`/play/${PLAN_ID}`);
  await page.getByRole('tab', { name: 'Crowd Picks', exact: true }).click();
  const card = page.getByRole('region', { name: 'Crowd Picks' });
  await expect(card.getByRole('status')).toContainText('You can’t pick your own set');
  await card.getByRole('button', { name: 'Odds and crowd picks' }).click();
  await expect(card.getByText('Live odds')).toBeVisible();
  await expect(card.getByRole('button', { name: names[0] })).toHaveCount(0);
  expect(fixture.unexpected).toEqual([]);
});

test('keeps picks free by default and pays more for the less likely winner on a phone', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await mockEvent(page, { role: 'player' });
  fixture.responses['eventOps.snapshot'] = { ...fixture.snapshot, crowdPicksRehearsal: true };
  const pairing = {
    matchId: crypto.randomUUID(),
    canPick: true,
    status: 'open',
    closedAt: null,
    winnerId: null,
    player1: { id: crypto.randomUUID(), name: names[0] },
    player2: { id: crypto.randomUUID(), name: names[1] },
    ownPick: null as string | null,
    ownWager: null as { stake: number; grossTenths: number } | null,
    market: {
      revision: 2,
      seedBps: 5000,
      source: 'even',
      sides: [
        { probabilityBps: 4500, picks: 1, stakedTenths: 10, returnsTenths: { 1: 21, 3: 58 } },
        { probabilityBps: 5500, picks: 2, stakedTenths: 30, returnsTenths: { 1: 17, 3: 49 } },
      ],
    },
  };
  const wallet = { availableTenths: 300 };
  fixture.queryResponses.set('eventOps.crowdPicks.view', () => ({
    featured: [pairing],
    wallet,
    tally: { decided: 0, correct: 0 },
  }));
  const attempts: unknown[] = [];
  fixture.mutationResponses.set('eventOps.crowdPicks.pick', (input) => {
    attempts.push(input);
    pairing.canPick = false;
    pairing.ownPick = pairing.player1.id;
    pairing.ownWager = { stake: 1, grossTenths: 21 };
    wallet.availableTenths = 290;
    return null;
  });
  await page.goto(`/play/${PLAN_ID}`);
  await page.getByRole('tab', { name: 'Crowd Picks', exact: true }).click();
  const card = page.getByRole('region', { name: 'Crowd Picks' });
  await expect(card).toContainText('30 points available');
  const stake = card.getByRole('switch', { name: 'Stake 1 play point' });
  await expect(stake).toHaveAttribute('aria-checked', 'false');
  await stake.focus();
  await page.keyboard.press('Space');
  await expect(card).toContainText('Get 2.1 points if correct');
  await expect(card).toContainText('Get 1.7 points if correct');
  await card.getByRole('button', { name: 'Odds and crowd picks' }).click();
  await expect(card).toContainText('1 pick · 1 pt staked');
  await expect(card).toContainText('2 picks · 3 pts staked');
  await ready(page);
  await page.screenshot({ path: info.outputPath('stake-preview.png') });
  await card.getByRole('button', { name: names[0] }).click();
  await expect(card).toContainText('29 points available');
  await expect(card).toContainText('2.1 points if correct');
  expect(attempts).toEqual([
    expect.objectContaining({
      planId: PLAN_ID,
      matchId: pairing.matchId,
      entrantId: pairing.player1.id,
      wager: { stake: 1, grossTenths: 21, quoteRevision: 2 },
    }),
  ]);
});

test('shows signed-out spectators the crowd choices before they join', async ({ page }) => {
  const fixture = await mockEvent(page);
  const matchId = fixture.snapshot.matches[0]!.id;
  fixture.responses['eventOps.crowdPicks.match'] = {
    eventName: fixture.snapshot.plan.name,
    status: 'open',
    sides: [
      {
        name: names[0],
        legacyCount: 3,
        pickers: [{ kind: 'spectator', name: 'Spectator AA1234', id: 'aa123456789abcdef0000000' }],
      },
      { name: names[1], legacyCount: 0, pickers: [] },
    ],
  };
  fixture.responses['eventOps.snapshot'] = {
    ...fixture.snapshot,
    crowdPicksRehearsal: true,
    crowdPickMatchIds: [matchId],
    featuredCrowdPick: {
      matchId,
      status: 'open',
      source: 'forecast',
      sides: [
        { ...evenSide, name: names[0], picks: 4 },
        { ...evenSide, name: names[1] },
      ],
    },
  };
  await page.goto(`/play/${PLAN_ID}`);
  await page.getByRole('tab', { name: 'Crowd Picks', exact: true }).click();
  const card = page.getByRole('region', { name: 'Crowd Picks' });
  await expect(page.getByRole('tab', { name: 'Crowd Picks', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(card.getByRole('link', { name: 'Sign in to pick' })).toHaveAttribute(
    'href',
    `/login?crowdPicks=${PLAN_ID}`,
  );
  await expect(card.getByRole('link', { name: 'Crowd Picks leaderboard' })).toBeVisible();
  await card.getByRole('button', { name: 'Odds and crowd picks' }).click();
  await expect(card).toContainText('4 picks');
  await expect(card).toContainText(names[0]!);
  await card.getByRole('button', { name: 'Who picked whom' }).click();
  await expect(card.getByRole('link', { name: 'Spectator AA1234' })).toBeVisible();
  await expect(card.getByRole('link', { name: 'View match picks' })).toHaveAttribute(
    'href',
    `/crowd-picks/matches/${PLAN_ID}/${matchId}`,
  );
  expect(fixture.unexpected).toEqual([]);
});

test('the Crowd Picks link keeps the event’s linked-player context', async ({ page }) => {
  const fixture = await mockEvent(page, { role: 'player' });
  fixture.responses['eventOps.snapshot'] = { ...fixture.snapshot, crowdPicksRehearsal: true };
  const player = fixture.snapshot.matches[0]!;
  fixture.responses['me.claims'] = [
    { status: 'approved', playerId: player.player1Id, playerName: player.player1Name },
  ];
  fixture.responses['eventOps.crowdPicks.view'] = {
    featured: [],
    tally: { decided: 0, correct: 0 },
  };

  await page.goto(`/play/${PLAN_ID}#crowd-picks`);
  await expect(page.getByText('Your linked profile:')).toContainText(player.player1Name!);
  await expect(page.getByRole('tab', { name: 'Crowd Picks', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('region', { name: 'Crowd Picks' })).toContainText(
    'No picks open right now',
  );
  expect(fixture.unexpected).toEqual([]);
});

test('a spectator can pick for free and follow the result after the next window opens', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await mockEvent(page, { role: 'player' });
  fixture.responses['eventOps.snapshot'] = { ...fixture.snapshot, crowdPicksRehearsal: true };
  const match = {
    matchId: crypto.randomUUID(),
    player1: { id: crypto.randomUUID(), name: 'Moss' },
    player2: { id: crypto.randomUUID(), name: 'Cloud' },
    canPick: true,
    ownPick: null as string | null,
    winnerId: null as string | null,
    closedAt: null as number | null,
    status: 'open',
    market: evenMarket,
  };
  const featured = [match];
  const tally = { correct: 0, decided: 0 };
  fixture.queryResponses.set('eventOps.crowdPicks.view', () => ({ featured, tally, wallet: null }));
  const attempts: unknown[] = [];
  fixture.mutationResponses.set('eventOps.crowdPicks.pick', (input) => {
    attempts.push(input);
    match.ownPick = match.player1.id;
    match.canPick = false;
    return null;
  });
  await page.goto(`/play/${PLAN_ID}#crowd-picks`);
  const card = page.getByRole('region', { name: 'Crowd Picks' });
  await expect(card.getByRole('switch')).toHaveCount(0);
  await card.getByRole('button', { name: 'Moss' }).click();
  await expect(card).toContainText('Pick saved for Moss');
  expect(attempts).toEqual([
    {
      planId: PLAN_ID,
      matchId: match.matchId,
      entrantId: match.player1.id,
      requestId: expect.any(String),
      publicChoice: true,
    },
  ]);
  featured.push({
    ...match,
    matchId: crypto.randomUUID(),
    canPick: true,
    ownPick: null,
    player1: { id: crypto.randomUUID(), name: 'Rain' },
    player2: { id: crypto.randomUUID(), name: 'Sun' },
  });
  match.closedAt = Date.now();
  match.status = 'settled';
  match.winnerId = match.player1.id;
  tally.decided = tally.correct = 1;
  await expect(card.getByRole('button', { name: 'Rain' })).toBeEnabled();
  await card.getByRole('button', { name: 'Your recent picks' }).click();
  await expect(card.getByText('You picked Moss · Moss won')).toBeVisible();
  await card.screenshot({ path: info.outputPath('spectator-picks.png') });
  expect(fixture.unexpected).toEqual([]);
});

test('Event setup can turn on automatic Crowd Picks', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await mockEvent(page, { role: 'admin' });
  const automatic = { enabled: false };
  fixture.responses['eventOps.overview'] = {
    ...fixture.overview,
    crowdPicksAutomatic: automatic,
  };
  const attempts: unknown[] = [];
  fixture.mutationResponses.set('eventOps.crowdPicks.configure', (input) => {
    attempts.push(input);
    automatic.enabled = true;
    return null;
  });
  await page.goto(`/operate/${PLAN_ID}?view=run`);
  const toggle = page.getByRole('switch', { name: 'Open Crowd Picks automatically' });
  await expect(toggle).toHaveCount(0);
  await page.getByRole('tab', { name: 'Event setup', exact: true }).press('Enter');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  expect(attempts).toEqual([{ planId: PLAN_ID, enabled: true, requestId: expect.any(String) }]);
  const panel = page.getByRole('region', { name: 'Crowd Picks' });
  await expect(panel.getByRole('link', { name: 'View Crowd Picks' })).toHaveAttribute(
    'href',
    `/play/${PLAN_ID}#crowd-picks`,
  );
  await panel.screenshot({ path: info.outputPath('automatic-crowd-picks.png') });
  expect(fixture.unexpected).toEqual([]);
});

for (const theme of ['light', 'dark'] as const)
  for (const width of [390, 1440]) {
    test(`21 open picks, keyboard selection in ${theme} at ${width}`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
      const fixture = await mockEvent(page, { role: 'player' });
      const sample = fixture.snapshot.matches.find((m) => m.status === 'ready')!;
      const matches = Array.from({ length: 21 }, (_, i) => ({
        ...sample,
        id: crypto.randomUUID(),
        label: `Ladder round 1 · Set ${i + 1}`,
        player1Name: i === 20 ? names[0] : `Entrant ${i * 2 + 1}`,
        player2Name: `Entrant ${i * 2 + 2}`,
        player1Id: crypto.randomUUID(),
        player2Id: crypto.randomUUID(),
      }));
      const featured = matches.map((m) => ({
        matchId: m.id,
        player1: { id: m.player1Id, name: m.player1Name },
        player2: { id: m.player2Id, name: m.player2Name },
        canPick: true,
        ownPick: null,
        winnerId: null,
        closedAt: null,
        status: 'open',
        market: evenMarket,
      }));
      const openCrowdPicks = matches.map((m) => ({
        matchId: m.id,
        status: 'open',
        source: 'even',
        sides: [
          { ...evenSide, name: m.player1Name },
          { ...evenSide, name: m.player2Name },
        ],
      }));
      fixture.responses['eventOps.snapshot'] = {
        ...fixture.snapshot,
        matches,
        crowdPicksRehearsal: true,
        openCrowdPicks,
        featuredCrowdPick: openCrowdPicks[0],
      };
      fixture.queryResponses.set('eventOps.crowdPicks.view', () => ({
        featured,
        tally: { correct: 0, decided: 0 },
        wallet: { availableTenths: 300 },
      }));
      const attempts: unknown[] = [];
      fixture.mutationResponses.set('eventOps.crowdPicks.pick', (input) => {
        attempts.push(input);
        return null;
      });
      await page.goto(`/play/${PLAN_ID}#crowd-picks`);
      const card = page.getByRole('region', { name: 'Crowd Picks' });
      await card.getByRole('switch').click();
      const choices = page.getByRole('button', { name: /View odds for/ });
      await expect(choices).toHaveCount(21);
      await choices.last().focus();
      await page.keyboard.press('Enter');
      await expect(page.locator('#crowd-picks')).toBeFocused();
      await expect(card.getByRole('switch')).not.toBeChecked();
      await card.getByRole('button', { name: 'Odds and crowd picks' }).click();
      await expect(card.getByRole('button', { name: 'Entrant 42' })).toBeEnabled();
      await expect(page.locator('body')).toHaveJSProperty('scrollWidth', width);
      await page.screenshot({ path: info.outputPath('multi.png') });
      expect(
        (
          await new AxeBuilder({ page })
            .include('.ladder-crowd-tab')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
      await card.getByRole('button', { name: 'Entrant 42' }).click();
      await expect
        .poll(() => attempts)
        .toEqual([
          expect.objectContaining({ matchId: matches[20]!.id, entrantId: matches[20]!.player2Id }),
        ]);
    });
  }

for (const theme of ['light', 'dark']) {
  for (const width of [390, 1440]) {
    test(`edits an open pick with reserved points in ${theme} at ${width}px`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
      const fixture = await mockEvent(page, { role: 'player' });
      fixture.responses['eventOps.snapshot'] = { ...fixture.snapshot, crowdPicksRehearsal: true };
      const player1 = { id: crypto.randomUUID(), name: names[0] };
      const player2 = { id: crypto.randomUUID(), name: names[1] };
      const pairing = {
        matchId: crypto.randomUUID(),
        player1,
        player2,
        status: 'open',
        closedAt: null,
        winnerId: null,
        canPick: false,
        ownPick: player1.id,
        ownWager: { stake: 3, grossTenths: 53 } as { stake: number; grossTenths: number } | null,
        market: { ...evenMarket, revision: 4 },
        edit: { revision: 1, availableTenths: 30, quote: evenMarket },
      };
      const wallet = { availableTenths: 0 };
      fixture.queryResponses.set('eventOps.crowdPicks.view', () => ({
        featured: [pairing],
        wallet,
        tally: { correct: 0, decided: 0 },
      }));
      const attempts: unknown[] = [];
      fixture.mutationResponses.set('eventOps.crowdPicks.pick', (input) => {
        attempts.push(input);
        pairing.ownPick = player2.id;
        pairing.ownWager = attempts.length === 1 ? { stake: 1, grossTenths: 19 } : null;
        pairing.edit.revision++;
        wallet.availableTenths = pairing.ownWager ? 20 : 30;
        return null;
      });
      await page.goto(`/play/${PLAN_ID}`);
      await page.getByRole('tab', { name: 'Crowd Picks', exact: true }).click();
      const card = page.getByRole('region', { name: 'Crowd Picks' });
      const change = card.getByRole('button', { name: 'Change pick' });
      await change.focus();
      await page.keyboard.press('Enter');
      const save = card.getByRole('button', { name: 'Save changes' });
      await expect(save).toBeDisabled();
      await card.getByRole('button', { name: names[1] }).click();
      await card.getByRole('button', { name: '1 point', exact: true }).click();
      await expect(card).toContainText('2 points available after saving');
      await expect(card).toContainText('Get 1.9 points if correct');
      await ready(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      expect(
        (
          await new AxeBuilder({ page })
            .include('.crowd-picks-anchor')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
      await page.screenshot({ path: info.outputPath('edit.png'), fullPage: true });
      await save.click();
      await expect(card.getByRole('status')).toContainText(`Pick saved for ${player2.name}`);
      expect(attempts[0]).toMatchObject({
        expectedPickRevision: 1,
        entrantId: player2.id,
        wager: { stake: 1, grossTenths: 19, quoteRevision: 0 },
      });
      await change.click();
      await card.getByRole('button', { name: 'Free', exact: true }).click();
      await card.getByRole('button', { name: 'Cancel', exact: true }).click();
      expect(attempts).toHaveLength(1);
      await change.click();
      await card.getByRole('button', { name: 'Free', exact: true }).click();
      await save.click();
      await expect(card.getByText('3 points available', { exact: true })).toBeVisible();
      expect(attempts[1]).toMatchObject({ expectedPickRevision: 2, entrantId: player2.id });
      expect(attempts[1]).not.toHaveProperty('wager');
      expect(fixture.unexpected).toEqual([]);
    });
  }
}
