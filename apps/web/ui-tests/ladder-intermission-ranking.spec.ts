import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { BroadcastLadderField } from '../src/lib/broadcastProgress';
import { mockEvent, PLAN_ID, ready } from './fixtures';

for (const width of [1280, 1920]) {
  for (const theme of ['dark', 'light'] as const) {
    test(`OBS ladder ranking shows all twelve places at ${width} ${theme}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: (width * 9) / 16 });
      await page.emulateMedia({ colorScheme: theme });
      const fixture = await mockEvent(page);
      const entrants = Array.from({ length: 12 }, (_, index) => ({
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
        standings: entrants.map(({ id }, index) => ({
          id,
          place: index + 1,
          wins: 2,
          losses: 1,
          byes: 0,
          opposition: 5,
          gameDifference: 1,
        })),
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
      const columns = page.getByRole('list', { name: 'Standings through round 3' });
      await expect(columns).toHaveCount(2);
      await expect(columns.first().locator('li > b')).toHaveText(['1', '2', '3', '4', '5', '6']);
      await expect(columns.last().locator('li > b')).toHaveText(['7', '8', '9', '10', '11', '12']);
      await expect(columns.locator('li > span')).toHaveText(entrants.map(({ name }) => name));
      await expect(page.getByText('Game differential')).toHaveCount(0);
      await ready(page);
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
