import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { mockEvent, ready } from './fixtures';

const playerId = 'ac184b5a-fba4-4bc9-9ee9-c1610d3c8373';
const playerName = 'Returning Player With An Exceptionally Long Tournament Alias';
const stats = { rank: 1, correct: 7, decided: 9 };

for (const theme of ['light', 'dark'] as const) {
  for (const width of [390, 1440]) {
    test(`shows settled Crowd Picks on the board and profile at ${width}px in ${theme}`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
      const { responses, unexpected } = await mockEvent(page);
      responses['crowdStandings.leaderboard'] = {
        enabled: true,
        entries: [
          { playerId, name: playerName, ...stats },
          {
            playerId: '05de9625-1e4c-4071-9274-789cb5802548',
            name: 'Moss',
            rank: 2,
            correct: 6,
            decided: 9,
          },
        ],
        minimum: 8,
        window: 12,
      };
      responses['public.player'] = {
        player: {
          id: playerId,
          name: playerName,
          companyCode: null,
          companyName: null,
          verified: true,
          characters: [],
        },
        rating: null,
        events: [],
        nights: [],
        doublesResults: [],
        characterSets: {},
        crowdPicks: stats,
      };

      await page.goto('/crowd-picks');
      await expect(page.getByRole('heading', { name: 'Crowd Picks', level: 1 })).toBeVisible();
      const instructions = page.getByRole('button', { name: 'How to play' });
      await instructions.focus();
      await page.keyboard.press('Space');
      await expect(
        page.getByText('Start each event with 30 play points', { exact: false }),
      ).toBeVisible();
      const row = page.getByRole('row').filter({ hasText: playerName });
      await expect(row).toContainText('7 of 9');
      await ready(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations,
      ).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath('crowd-standings.png') });
      if (width === 390 && theme === 'light')
        await page.locator('.crowd-standings-page').screenshot({
          path: testInfo.outputPath('crowd-picks-release.png'),
        });

      const playerLink = row.getByRole('link', { name: playerName });
      await playerLink.focus();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(`/players/${playerId}`);
      const profile = page.getByRole('region', { name: 'Crowd Picks' });
      await expect(profile).toContainText('7 of 9');
      await expect(profile).toContainText('Rank 1');
      await expect(profile.getByRole('link', { name: 'Crowd Picks leaderboard' })).toBeVisible();
      await ready(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await profile.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath('crowd-picks-profile.png') });
      expect(unexpected).toEqual([]);
    });
  }
}

test('lets a spectator turn off the public default and later share again', async ({ page }) => {
  const { responses, queryResponses, mutationResponses, unexpected } = await mockEvent(page, {
    role: 'player',
  });
  let visible = true;
  responses['crowdStandings.leaderboard'] = { enabled: true, minimum: 8, window: 12, entries: [] };
  queryResponses.set('crowdStandings.preference', () => ({
    enabled: true,
    eligible: true,
    visible,
  }));
  mutationResponses.set('crowdStandings.setPreference', (input) => {
    visible = (input as { visible: boolean }).visible;
    return { visible };
  });

  await page.setViewportSize({ width: 390, height: 360 });
  await page.goto('/crowd-picks#crowd-picks-visibility');
  const preference = page.getByRole('switch', { name: 'Show my Crowd Picks stats publicly' });
  await expect(preference).toHaveAttribute('aria-checked', 'true');
  await expect(preference).toBeInViewport();
  await preference.focus();
  await page.keyboard.press('Space');
  await expect(preference).toHaveAttribute('aria-checked', 'false');
  await preference.focus();
  await page.keyboard.press('Space');
  await expect(preference).toHaveAttribute('aria-checked', 'true');
  expect(unexpected).toEqual([]);
});

test('hides previously shared stats if a public leaderboard refresh fails', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-10-04T00:00:00Z') });
  const { responses, queryFailures, unexpected } = await mockEvent(page);
  const procedure = 'crowdStandings.leaderboard';
  responses[procedure] = {
    enabled: true,
    minimum: 8,
    window: 12,
    entries: [{ playerId, name: playerName, ...stats }],
  };

  await page.goto('/crowd-picks');
  await expect(page.getByRole('link', { name: playerName })).toBeVisible();
  queryFailures.set(procedure, 'Connection interrupted');
  await page.clock.fastForward(31_000);
  await expect(page.getByText('Crowd Picks standings could not be loaded.')).toBeVisible();
  await expect(page.getByRole('link', { name: playerName })).toHaveCount(0);

  queryFailures.delete(procedure);
  responses[procedure] = { enabled: true, minimum: 8, window: 12, entries: [] };
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'No ranked spectators yet' })).toBeVisible();
  expect(unexpected).toEqual([]);
});
