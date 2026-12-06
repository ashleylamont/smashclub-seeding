import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { mockEvent, PLAN_ID, ready } from './fixtures';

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
      },
    ],
    tally: { decided: 0, correct: 0 },
  }));
  await page.goto(`/play/${PLAN_ID}`);
  const card = page.getByRole('region', { name: 'Crowd Picks' });
  await expect(card.getByRole('status')).toContainText('Crowd Picks updates interrupted.');
  fixture.queryFailures.delete(procedure);
  await card.getByRole('button', { name: 'Retry' }).click();
  await expect(card.getByRole('button', { name: names[0] })).toBeEnabled();
});
