import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import {
  buildPipelineBracket,
  knockoutMatchName,
  type TournamentSlot,
} from '@smashclub/tournament-formats';
import { chooseOption } from '../test-support/controls';
import type { PublicEventSnapshot } from '../src/lib/usePlayerEventHub';
import { mockEvent, PLAN_ID, ready } from './fixtures';

type Field = NonNullable<PublicEventSnapshot['qualification']>[number];
type Match = PublicEventSnapshot['matches'][number];
const entrants = Array.from({ length: 40 }, (_, index) => ({
  id: `ladder-${index + 1}`,
  name:
    index === 16
      ? 'Harbour Lantern Collector with a very long tournament alias'
      : `Entrant ${index + 1}`,
}));
const order = entrants.map(({ id }) => id);
const settled = [order[16]!, ...order.filter((_, index) => index !== 16)];
const name = (id: string | null) => entrants.find((item) => item.id === id)?.name ?? 'TBD';
const selected = order[16]!;
const standings = (ids: string[]) =>
  ids.map((id, index) => ({
    id,
    place: index + 1,
    wins: index % 3,
    byes: 0,
    opposition: 5,
    gameDifference: 0,
  }));
const groups = ['Championship', 'Placement', 'Placement 2', 'Placement 3', 'Placement 4'];

function publishedFinals(template: Match, ids: string[]) {
  const brackets = groups.map((title, index) => ({
    id: `bracket-${index}`,
    division: 'upper' as const,
    stage: index ? ('consolation' as const) : ('main' as const),
    rankStart: index * 8 + 1,
    title,
    entrantIds: ids.slice(index * 8, index * 8 + 8),
    winnerId: null,
    complete: false,
    standings: [],
    eventPlanId: PLAN_ID,
    createdAt: '2026-10-04T00:00:00Z',
  }));
  const matches = brackets.flatMap((bracket) =>
    buildPipelineBracket(
      bracket.id,
      bracket.entrantIds.map((entrantId): TournamentSlot => ({ kind: 'entrant', entrantId })),
      'single_elimination',
    ).map((m): Match => ({
      ...template,
      id: m.id,
      label: knockoutMatchName(m, 8)!,
      division: bracket.division,
      stage: bracket.stage,
      poolIndex: null,
      nativeBracketId: bracket.id,
      nativeRound: m.round,
      nativeSlot: m.slot,
      player1Id: m.sides[0].kind === 'entrant' ? m.sides[0].entrantId : null,
      player2Id: m.sides[1].kind === 'entrant' ? m.sides[1].entrantId : null,
      player1Name: name(m.sides[0].kind === 'entrant' ? m.sides[0].entrantId : null),
      player2Name: name(m.sides[1].kind === 'entrant' ? m.sides[1].entrantId : null),
      parent1MatchId: m.sides[0].kind === 'winner' ? m.sides[0].matchId : null,
      parent2MatchId: m.sides[1].kind === 'winner' ? m.sides[1].matchId : null,
      status: m.round === 1 ? 'ready' : 'blocked',
      outcome: null,
      winnerId: null,
      score1: null,
      score2: null,
      stationId: null,
    })),
  );
  return { brackets, matches };
}

for (const theme of ['light', 'dark'])
  for (const width of [390, 1440])
    test(`40 entrants · ${theme} · ${width}: browse rounds, select paths and publish five finals groups`, async ({
      page,
    }, info) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((theme) => localStorage.setItem('smashclub:theme', theme), theme);
      const fixture = await mockEvent(page, { idle: true });
      const { snapshot } = fixture;
      const template = snapshot.matches[0]! as unknown as Match;
      const matches = Array.from({ length: 2 }, (_, index) => index + 1).flatMap((round) =>
        Array.from({ length: 20 }, (_, index): Match => {
          const player1Id = order[index * 2]!,
            player2Id = order[index * 2 + 1]!;
          const review = round === 2 && [1, 2].includes(index);
          const complete = round === 1 || index === 0 || index === 1;
          return {
            ...template,
            id: `set-${round}-${index}`,
            label: `Ladder round ${round} · Set ${index + 1}`,
            division: 'upper',
            stage: 'group',
            poolIndex: 0,
            nativeBracketId: null,
            nativeRound: round,
            nativeSlot: index,
            parent1MatchId: null,
            parent2MatchId: null,
            player1Id,
            player2Id,
            player1Name: name(player1Id),
            player2Name: name(player2Id),
            status: complete ? 'complete' : 'ready',
            outcome: complete ? 'played' : null,
            winnerId: complete ? player1Id : null,
            score1: complete ? 3 : null,
            score2: complete ? 1 : null,
            stationId: null,
            scoreReviewPending: review,
          };
        }),
      );
      const field: Field = {
        division: 'upper',
        poolIndex: 0,
        kind: 'ladder',
        round: 2,
        rounds: 2,
        complete: false,
        played: 1,
        scheduled: 20,
        standingsThroughRound: 1,
        ladderHistory: [
          { round: 0, order },
          { round: 1, order: settled },
        ],
        standings: standings(settled),
      };
      const data = {
        ...snapshot,
        plan: {
          ...snapshot.plan,
          structure: 'pipeline',
          structureOptions: {
            roundRobinMeetings: 1,
            pipeline: {
              divisions: 1,
              qualification: { kind: 'ladder', rounds: 2, roundScheduling: 'rolling' },
              finals: [
                { name: 'Championship', kind: 'single_elimination', entrants: 8 },
                { name: 'Placement', kind: 'single_elimination', entrants: 8 },
              ],
              repeatLast: true,
            },
          },
        },
        entrants,
        matches,
        qualification: [field],
        nativeBrackets: [],
        poolSchedules: snapshot.poolSchedules.filter(
          ({ division, poolIndex }) => division === 'upper' && poolIndex === 0,
        ),
        stationQueues: [],
        poolRounds: [],
        pendingFinals: [],
      };
      fixture.responses['eventOps.snapshot'] = data;
      await page.goto(`/play/${PLAN_ID}?player=${selected}#event-pools`);
      const board = page.locator('.ladder-round-board');
      const round2 = board.getByRole('region', { name: 'Round 2', exact: true });
      await expect(round2).toBeVisible();
      await expect(round2.getByText('W 3–1', { exact: true })).toHaveCount(2);
      await expect(round2.getByText('L 1–3', { exact: true })).toHaveCount(2);
      await expect(round2.getByText('Under review', { exact: true })).toHaveCount(4);
      const reviewed = round2.locator(`[data-ladder-entrant="${order[2]}"]`);
      await expect(reviewed).toContainText('W 3–1');
      await expect(reviewed).toContainText('Under review');
      const unrecorded = round2.locator(`[data-ladder-entrant="${order[4]}"]`);
      await expect(unrecorded).toContainText('Under review');
      await expect(unrecorded.getByText(/^[WL] \d/)).toHaveCount(0);
      await expect(round2.getByText('Projected brackets', { exact: true })).toBeVisible();
      await expect(round2.getByText('Placement 4 (places 33–40)', { exact: true })).toBeVisible();
      const own = round2.locator(`[data-ladder-entrant="${selected}"]`);
      await expect(own).toHaveAttribute('data-own', 'true');
      if (width === 390) {
        await expect(board.getByRole('region', { name: 'Round 1', exact: true })).toBeHidden();
        await expect(own.getByText('You', { exact: true })).toBeVisible();
        await board.getByRole('button', { name: 'Previous round' }).click();
        await expect(board.getByRole('region', { name: 'Round 1', exact: true })).toBeVisible();
        await board.getByRole('button', { name: 'Back to current round' }).click();
        await expect(round2).toBeVisible();
        await board.getByRole('button', { name: 'Next round' }).click();
        await expect(
          board.getByRole('region', { name: 'Final standings', exact: true }),
        ).toContainText('Awaiting prior round standings');
        await board.getByRole('button', { name: 'Back to current round' }).click();
      } else {
        await own.focus();
        await page.keyboard.press('Enter');
        await expect(own).toHaveAttribute('aria-pressed', 'true');
        await expect(own).toBeFocused();
        expect(await own.evaluate((row) => getComputedStyle(row).outlineWidth)).toBe('2px');
        await expect(board.locator('.ladder-round-routes > path').first()).toBeVisible();
        await expect(board.locator('.ladder-round-match-readout')).toContainText('Result pending');
        await board.getByRole('checkbox', { name: 'Show opponent movement' }).check();
        await expect(board.locator('.ladder-round-routes > path[data-opponent]')).toHaveCount(1);
      }
      await ready(page);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBe(width);
      await page.screenshot({ path: info.outputPath(`ladder-${width}-${theme}.png`) });
      if (width === 1440) await board.getByRole('button', { name: 'Clear selection' }).click();
      expect(
        (
          await new AxeBuilder({ page })
            .include('.ladder-round-board')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .analyze()
        ).violations,
      ).toEqual([]);

      await page.getByRole('tab', { name: 'Stage 2 – Bracket' }).click();
      const picker = page.getByRole('combobox', { name: 'Choose a finals bracket' });
      await picker.click();
      const values = await page
        .getByRole('listbox')
        .locator('[role=option]')
        .evaluateAll((options) => options.map((option) => option.getAttribute('data-value')));
      await page.keyboard.press('Escape');
      expect(values).toEqual(['upper:1', 'upper:9', 'upper:17', 'upper:25', 'upper:33']);
      await expect(page.getByText('Ladder place 1', { exact: true })).toBeVisible();
      await expect(page.getByText('Ladder place 8', { exact: true })).toBeVisible();
      const draw = page.locator('#event-brackets');
      await expect(draw.locator('.event-bracket-feed')).toHaveCount(6);
      await expect(
        draw.getByRole('heading', { name: 'Quarter-finals', exact: true }),
      ).toBeVisible();
      await ready(page);
      await page.screenshot({ path: info.outputPath(`preview-${width}-${theme}.png`) });
      if (width === 1440 && theme === 'dark') {
        for (const place of [1, 9, 17, 25]) {
          await chooseOption(picker, `upper:${place}`);
          await expect(draw.getByText(`Ladder place ${place}`, { exact: true })).toBeVisible();
        }
      }
      await chooseOption(picker, 'upper:33');
      await expect(draw.getByText('Ladder place 33', { exact: true })).toBeVisible();
      await expect(draw.getByText('Ladder place 40', { exact: true })).toBeVisible();
      const actual = publishedFinals(template, order);
      Object.assign(data, {
        nativeBrackets: actual.brackets,
        matches: [
          ...matches.map((m) => ({
            ...m,
            status: 'complete',
            outcome: 'played',
            scoreReviewPending: false,
            winnerId: m.player1Id,
            score1: 3,
            score2: 1,
          })),
          ...actual.matches,
        ],
      });
      Object.assign(field, {
        complete: true,
        round: 2,
        standingsThroughRound: 2,
        ladderHistory: [...field.ladderHistory!, { round: 2, order }],
        standings: standings(order),
      });
      await expect(draw.getByText('Ladder place 33', { exact: true })).toHaveCount(0);
      await expect(draw.locator(`[data-entrant-id="${order[32]}"]`)).toContainText('Entrant 33');
      if (width === 1440 && theme === 'dark') {
        for (const place of [1, 9, 17, 25, 33]) {
          await chooseOption(picker, `upper:${place}`);
          await expect(draw.locator(`[data-entrant-id="${order[place - 1]}"]`)).toContainText(
            'Seed 1',
          );
          await expect(draw.getByText(`Ladder place ${place}`, { exact: true })).toHaveCount(0);
        }
      }
      await page.getByRole('tab', { name: 'Standings', exact: true }).click();
      await page.getByRole('tab', { name: 'Stage 2 – Bracket' }).click();
      await expect(picker).toHaveAttribute('data-value', 'upper:33');
      await page.reload();
      await page.getByRole('tab', { name: 'Stage 2 – Bracket' }).click();
      await expect(picker).toHaveAttribute('data-value', 'upper:17');
      await expect(draw.locator('[data-selected-entrant=true]')).toContainText(name(selected));
      await expect(draw.locator('[data-selected-entrant=true]')).toContainText('Seed 1');
      await expect(draw.locator('.event-bracket-feed')).toHaveCount(6);
      expect(
        (
          await new AxeBuilder({ page })
            .include('#event-brackets')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
      await ready(page);
      await page.screenshot({ path: info.outputPath(`published-${width}-${theme}.png`) });
      // A published entrant can withdraw without changing their qualification place or bracket membership.
      field.standings = field.standings.map((row) =>
        row.place === 1 ? { ...row, withdrawn: true } : row,
      );
      await page.getByRole('tab', { name: 'Stage 1 – Ladder' }).click();
      const final = board.getByRole('region', { name: 'Final standings', exact: true });
      if (width === 390) await expect(final).toBeVisible();
      await expect(final.getByText('Assigned brackets', { exact: true })).toBeVisible();
      await expect(final.locator('.ladder-group-divider[data-published]')).toHaveCount(5);
      await expect(final.locator(`[data-ladder-entrant="${order[0]}"]`)).toContainText('Withdrawn');
      await expect(
        final.locator(`[data-ladder-entrant="${order[0]}"] .ladder-round-place`),
      ).toHaveText('1');
      await expect(
        final.locator(`[data-ladder-entrant="${order[8]}"] .ladder-round-place`),
      ).toHaveText('9');
      await page.getByRole('tab', { name: 'Standings', exact: true }).click();
      await expect(page.locator('.qualification-group-heading[data-published]')).toHaveCount(5);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBe(width);
      expect(fixture.unexpected).toEqual([]);
    });
