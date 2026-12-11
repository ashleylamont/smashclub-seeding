import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { BroadcastLadderField } from '../src/lib/broadcastProgress';
import { mockEvent, PLAN_ID, ready } from './fixtures';

for (const width of [1280, 1920]) {
  for (const theme of ['dark', 'light'] as const) {
    test(`OBS ladder metrics are self-explanatory and fit at ${width} ${theme}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: (width * 9) / 16 });
      await page.emulateMedia({ colorScheme: theme });
      const fixture = await mockEvent(page);
      const entrants = Array.from({ length: 8 }, (_, index) => ({
        id: `ladder-${index + 1}`,
        name:
          index === 0
            ? 'Harbour Lantern with a long Western Sydney tournament alias'
            : `Entrant ${index + 1}`,
      }));
      const field: BroadcastLadderField = {
        division: 'upper',
        poolIndex: 0,
        kind: 'ladder',
        round: 4,
        rounds: 5,
        complete: false,
        played: 2,
        scheduled: 4,
        standingsThroughRound: 3,
        standings: entrants.map(({ id }, index) => {
          // One undefeated and one winless entrant; the others have 2–1 or 1–2 records.
          const wins = [3, 2, 2, 2, 1, 1, 1, 0][index]!;
          const gameDifference = [5, 2, 1, 0, -1, -1, -2, -4][index]!;
          return {
            id,
            place: index + 1,
            wins,
            losses: 3 - wins,
            byes: 0,
            opposition: 5,
            gameDifference,
          };
        }),
      };
      fixture.responses['eventOps.snapshot'] = {
        ...fixture.snapshot,
        entrants,
        qualification: [field],
        plan: {
          ...fixture.snapshot.plan,
          structure: 'pipeline',
          structureOptions: {
            roundRobinMeetings: 1,
            pipeline: {
              divisions: 1,
              qualification: { kind: 'ladder', rounds: 5 },
              finals: [
                { name: 'Championship', kind: 'single_elimination', entrants: 8 },
                { name: 'Placement', kind: 'single_elimination', entrants: 8 },
              ],
              repeatLast: true,
            },
          },
        },
      };

      await page.goto(`/overlay/${PLAN_ID}?presentation=progress&progressContent=standings`);
      const table = page.getByRole('table', { name: 'Standings through round 3' });
      await expect(table).toBeVisible();
      await ready(page);
      await expect(table.getByRole('columnheader')).toHaveText([
        'Place',
        'Entrant',
        'Wins',
        'Losses',
        'Game differential',
      ]);
      await expect(table.locator('tbody tr').first().getByRole('cell')).toHaveText([
        '1',
        '3',
        '0',
        '+5',
      ]);
      await expect(table.locator('tbody tr').nth(4).getByRole('cell')).toHaveText([
        '5',
        '1',
        '2',
        '-1',
      ]);
      await expect(page.locator('.broadcast-intermission abbr')).toHaveCount(0);
      await expect(table.getByRole('rowheader').first()).toHaveText(entrants[0]!.name);
      expect(
        await page.locator('.intermission-content').evaluate((element) => {
          return (
            element.scrollHeight <= element.clientHeight + 1 &&
            element.scrollWidth <= element.clientWidth + 1
          );
        }),
      ).toBe(true);
      expect(
        (
          await new AxeBuilder({ page })
            .include('.broadcast-intermission')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
      await page.screenshot({ path: info.outputPath('ladder-intermission.png') });
    });
  }
}
