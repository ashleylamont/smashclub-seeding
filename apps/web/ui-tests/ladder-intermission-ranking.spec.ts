import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { BroadcastLadderField } from '../src/lib/broadcastProgress';
import { ladderResult, mockEvent, PLAN_ID, ready } from './fixtures';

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
        matches: [
          ladderResult(4, entrants[0]!, entrants[1]!, [1, 2]),
          ladderResult(3, entrants[0]!, entrants[1]!, [2, 0]),
          { ...ladderResult(5, entrants[0]!, entrants[1]!, [3, 0]), stage: 'main' },
          { ...ladderResult(5, entrants[1]!, entrants[2]!, [2, 0]), poolIndex: 1 },
          { ...ladderResult(5, entrants[1]!, entrants[2]!, [2, 0]), status: 'playing' },
          { ...ladderResult(5, entrants[2]!, entrants[3]!, [2, 0]), outcome: 'forfeit' },
          ...Array.from({ length: 4 }, (_, index) =>
            ladderResult(3, entrants[4 + index * 2]!, entrants[5 + index * 2]!, [2, index % 2]),
          ),
        ],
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
      await expect(page.locator('.intermission-ladder-grid h3 small')).toHaveText(['1–8', '9–12']);
      await expect(columns.first().locator('li > b')).toHaveText([
        '1',
        '2',
        '3',
        '4',
        '5',
        '6',
        '7',
        '8',
      ]);
      await expect(columns.last().locator('li > b')).toHaveText(['9', '10', '11', '12']);
      await expect(columns.locator('.intermission-ladder-name')).toHaveText(
        entrants.map(({ name }) => name),
      );
      const rows = columns.getByRole('listitem');
      await expect(rows.nth(0).locator('.intermission-ladder-score')).toHaveText('L 1–2');
      await expect(rows.nth(1).locator('.intermission-ladder-score')).toHaveText('W 2–1');
      await expect(rows.nth(2).locator('.intermission-ladder-score')).toHaveCount(0);
      await expect(rows.nth(3).locator('.intermission-ladder-score')).toHaveCount(0);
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
