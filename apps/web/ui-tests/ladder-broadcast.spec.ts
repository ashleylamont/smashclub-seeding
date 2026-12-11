import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { BroadcastLadderField } from '../src/lib/broadcastProgress';
import { mockEvent, PLAN_ID, ready } from './fixtures';

for (const [width, theme] of [
  [1280, 'dark'],
  [1920, 'light'],
] as const) {
  test(`ladder broadcast rotates published standings and offers a gameplay sidebar at ${width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: (width * 9) / 16 });
    await page.emulateMedia({ colorScheme: theme });
    const fixture = await mockEvent(page);
    const longAlias = 'Harbour Lantern with a long Western Sydney tournament alias';
    const order = Array.from({ length: 40 }, (_, index) => ({
      id: `ladder-${index + 1}`,
      name: index === 0 ? longAlias : `Entrant ${index + 1}`,
    }));
    const field: BroadcastLadderField = {
      division: 'upper',
      poolIndex: 0,
      kind: 'ladder',
      round: 3,
      rounds: 5,
      complete: false,
      played: 13,
      scheduled: 20,
      standingsThroughRound: 2,
      activeRounds: [
        { round: 3, played: 13, scheduled: 20 },
        { round: 4, played: 1, scheduled: 20 },
      ],
      standings: order.map(({ id }, index) => ({
        id,
        place: index + 1,
        wins: 2,
        byes: 0,
        opposition: 5,
        gameDifference: 1,
      })),
    };
    fixture.responses['eventOps.snapshot'] = {
      ...fixture.snapshot,
      entrants: order,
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
    const table = page.getByRole('table', { name: 'Standings through round 2' });
    await expect(table).toBeVisible();
    await expect(table).toContainText(longAlias);
    await expect(page.getByText('Championship (places 1–8) · Projected bracket')).toBeVisible();
    await expect(table).not.toContainText('Entrant 7');
    await expect(page.getByText('Rounds 3 and 4 / 5')).toBeVisible();
    await ready(page);
    expect(
      await page
        .locator('.intermission-content')
        .evaluate(
          (element) =>
            element.scrollHeight <= element.clientHeight + 1 &&
            element.scrollWidth <= element.clientWidth + 1,
        ),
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
    const names: string[] = [];
    for (let index = 0; index < 10; index++) {
      names.push(...(await table.locator('tbody th').allTextContents()));
      if (index < 9) await page.keyboard.press('ArrowRight');
    }
    expect(names).toEqual(order.map(({ name }) => name));

    await page.goto(`/overlay/${PLAN_ID}?presentation=gameplay`);
    await expect(page.locator('.broadcast-topline')).toContainText('LADDER');
    await expect(page.getByRole('region', { name: 'Current ladder standings' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Display setup' }).click();
    const toggle = page.getByRole('switch', { name: 'Show ladder standings during play' });
    await toggle.focus();
    await toggle.press('Space');
    await expect(page).toHaveURL(/ladderStandings=1/);
    await page.keyboard.press('Escape');
    const rail = page.getByRole('region', { name: 'Current ladder standings' });
    await expect(rail).toContainText('Standings through round 2');
    await expect(rail.getByRole('listitem')).toHaveCount(3);
    await expect(rail).toContainText(longAlias);
    await expect(rail).not.toContainText('Entrant 4');
    await expect(page.getByRole('region', { name: 'Transparent game capture area' })).toBeVisible();
    await ready(page);
    expect(await rail.evaluate((element) => element.scrollHeight <= element.clientHeight + 1)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath('ladder-gameplay.png') });
    await page.reload();
    await expect(rail.getByRole('listitem')).toHaveCount(3);
    await page.goto(`/overlay/${PLAN_ID}?presentation=gameplay&camera=1&ladderStandings=1`);
    await expect(
      page.getByRole('region', { name: 'Transparent camera capture area' }),
    ).toBeVisible();
    await expect(rail).toHaveCount(0);
    field.complete = true;
    field.standings[0]!.withdrawn = true;
    Object.assign(fixture.responses['eventOps.snapshot'] as object, {
      nativeBrackets: Array.from({ length: 5 }, (_, index) => ({
        id: `finals-${index}`,
        title: index === 0 ? 'Championship' : index === 1 ? 'Placement' : `Placement ${index}`,
        division: 'upper',
        stage: index === 0 ? 'main' : 'consolation',
        rankStart: index * 8 + 1,
        entrantIds: order.slice(index * 8, index * 8 + 8).map(({ id }) => id),
        complete: false,
        winnerId: null,
        standings: [],
      })),
    });
    await page.goto(`/overlay/${PLAN_ID}?presentation=progress&progressContent=standings`);
    await expect(page.getByText('Championship (places 1–8) · Confirmed bracket')).toBeVisible();
    const finalTable = page.getByRole('table', { name: 'Final qualification standings' });
    await expect(finalTable).toContainText(`${longAlias} · Withdrawn`);
    await expect(finalTable.locator('tbody tr').first()).toContainText('1');
    await ready(page);
    await page.screenshot({ path: info.outputPath('ladder-confirmed-withdrawal.png') });
    expect(fixture.unexpected).toEqual([]);
  });
}
