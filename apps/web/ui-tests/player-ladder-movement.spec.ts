import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { PublicEventSnapshot } from '../src/lib/usePlayerEventHub';
import { chooseOption } from '../test-support/controls';
import { mockEvent, PLAN_ID, ready } from './fixtures';

type Field = NonNullable<PublicEventSnapshot['qualification']>[number];

for (const theme of ['dark', 'light'])
  for (const width of [320, 390, 1440])
    test(`ladder movement at ${width}px in ${theme} follows an entrant as rounds settle`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
      const fixture = await mockEvent(page, { idle: true });
      const { snapshot } = fixture;
      const entrant = {
        id: 'ladder-long-entrant',
        name: 'Harbour Lantern Collector with a very long tournament alias',
      };
      const entrants = [
        ...Array.from({ length: 47 }, (_, index) => ({
          id: `ladder-${index + 1}`,
          name: `Entrant ${index + 1}`,
        })),
        entrant,
      ];
      const order = entrants.map(({ id }) => id);
      const history = Array.from({ length: 13 }, (_, round) => {
        const movement = (round * 9) % order.length;
        const from = round % 2 ? [...order].reverse() : order;
        return { round, order: [...from.slice(movement), ...from.slice(0, movement)] };
      });
      const field: Field = {
        division: 'upper',
        poolIndex: 0,
        kind: 'ladder',
        round: 11,
        rounds: 12,
        complete: false,
        played: 11,
        scheduled: 24,
        activeRounds: [
          { round: 11, played: 11, scheduled: 24 },
          { round: 12, played: 0, scheduled: 24 },
        ],
        standingsThroughRound: 10,
        ladderHistory: history.slice(0, 11),
        standings: history[10]!.order.map((id, index) => ({
          id,
          place: index + 1,
          wins: 0,
          losses: 0,
          byes: 0,
          opposition: 0,
          gameDifference: 0,
        })),
      };
      fixture.responses['eventOps.snapshot'] = {
        ...snapshot,
        entrants,
        plan: {
          ...snapshot.plan,
          structure: 'pipeline',
          structureOptions: {
            roundRobinMeetings: 1,
            pipeline: {
              divisions: 1,
              qualification: { kind: 'ladder', rounds: 12 },
              finals: [{ name: 'Championship', kind: 'single_elimination', entrants: 8 }],
            },
          },
        },
        qualification: [field],
      };

      await page.goto(`/play/${PLAN_ID}#event-pools`);
      const ladder = page.getByRole('tabpanel', { name: 'Stage 1 – Ladder' });
      await expect(ladder.getByText('Rounds 11 and 12 of 12', { exact: true })).toBeVisible();
      await expect(ladder.getByText('Standings through round 10.', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Ladder movement', exact: true })).toHaveCount(
        0,
      );
      const picker = page.getByRole('combobox', { name: 'Find your matches' });
      await chooseOption(picker, entrant.id);
      const board = ladder.locator('.ladder-round-board');
      const selectedRows = (id: string) =>
        board.locator(`[data-ladder-entrant="${id}"][aria-pressed=true]`);
      const paths = board.locator('.ladder-round-routes > path');
      if (width === 1440) {
        await expect(selectedRows(entrant.id)).toHaveCount(11);
        await expect(paths).toHaveCount(10);
        const other = order[0]!;
        const alternate = board.locator(`[data-ladder-entrant="${other}"]`).first();
        await alternate.focus();
        await page.keyboard.press('Enter');
        await expect(selectedRows(other)).toHaveCount(11);
        await expect(picker).toContainText(entrant.name);
        await board.getByRole('button', { name: 'Clear selection' }).click();
        await expect(selectedRows(entrant.id)).toHaveCount(11);
        await chooseOption(picker, other);
        await expect(selectedRows(other)).toHaveCount(11);
        await expect(selectedRows(entrant.id)).toHaveCount(0);
        await chooseOption(picker, entrant.id);
      } else {
        await expect(selectedRows(entrant.id).filter({ visible: true })).toContainText('You');
      }

      field.ladderHistory = history;
      field.complete = true;
      field.standings = history[12]!.order.map((id, index) => ({
        ...field.standings.find((row) => row.id === id)!,
        place: index + 1,
      }));
      const lastPlace = history[12]!.order.indexOf(entrant.id) + 1;
      const final = board.getByRole('region', { name: 'Final standings' });
      await expect(
        final.locator(`[data-ladder-entrant="${entrant.id}"] .ladder-round-place`),
      ).toHaveText(String(lastPlace));
      if (width === 1440) await expect(paths).toHaveCount(12);
      await expect(picker).toContainText(entrant.name);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBe(width);
      await ready(page);
      expect(
        (
          await new AxeBuilder({ page })
            .include('.ladder-round-board')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
      await page.screenshot({ path: info.outputPath(`ladder-movement-${width}-${theme}.png`) });
      expect(fixture.unexpected).toEqual([]);
    });
