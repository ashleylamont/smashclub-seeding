import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { BroadcastLadderField } from '../src/lib/broadcastProgress';
import { ladderResult, mockEvent, PLAN_ID, ready } from './fixtures';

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
        losses: 0,
        byes: 0,
        opposition: 5,
        gameDifference: 1,
      })),
    };
    fixture.responses['eventOps.snapshot'] = {
      ...fixture.snapshot,
      entrants: order,
      matches: [
        ...fixture.snapshot.matches.filter(
          ({ division, poolIndex }) => division === 'upper' && poolIndex === 0,
        ),
        ...Array.from({ length: 20 }, (_, index) =>
          ladderResult(2, order[index * 2]!, order[index * 2 + 1]!, [2, index % 2]),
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
    const ranking = page.locator('.intermission-ladder-grid');
    await expect(page.getByText('Projected brackets')).toBeVisible();
    await expect(ranking.getByRole('list')).toHaveCount(5);
    await expect(ranking.locator('h3 span')).toHaveText([
      'Championship',
      'Placement',
      'Placement 2',
      'Placement 3',
      'Placement 4',
    ]);
    await expect(ranking.locator('h3 small')).toHaveText([
      '1–8',
      '9–16',
      '17–24',
      '25–32',
      '33–40',
    ]);
    await expect(ranking.locator('ol > li:first-child b')).toHaveText(['1', '9', '17', '25', '33']);
    await expect(ranking.getByRole('listitem')).toHaveCount(40);
    await expect(ranking.locator('.intermission-ladder-name')).toHaveText(
      order.map(({ name }) => name),
    );
    await expect(ranking.locator('.intermission-ladder-score')).toHaveCount(40);
    await expect(page.getByText(/Scores show each player’s latest set/)).toBeVisible();
    await expect(page.getByText('Rounds 3 and 4 / 5')).toBeVisible();
    await ready(page);
    const row = ranking.getByRole('listitem').first();
    await expect(row).toHaveAttribute('data-rank', '1');
    const publicQr = page.getByRole('img', { name: 'Scan to view the event' });
    await expect(publicQr).toBeVisible();
    const setupBox = (await page.getByRole('button', { name: 'Display setup' }).boundingBox())!;
    expect(setupBox.x + setupBox.width).toBeLessThan((await publicQr.boundingBox())!.x);
    const topRows = await ranking
      .locator('ol > li:first-child')
      .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().top));
    expect(Math.max(...topRows) - Math.min(...topRows)).toBeLessThanOrEqual(1);
    const minimumFontSize = width === 1280 ? 17 : 25;
    for (const text of await row.locator('b, .intermission-ladder-name').all()) {
      expect(
        await text.evaluate((element) => parseFloat(getComputedStyle(element).fontSize)),
      ).toBeGreaterThanOrEqual(minimumFontSize);
    }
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
    await page.clock.install();
    await page.goto(`/overlay/${PLAN_ID}?presentation=gameplay`);
    await expect(page.locator('.broadcast-topline')).toContainText('LADDER');
    await expect(page.locator('.broadcast-recent-sets small').first()).toHaveText('Ladder round 2');
    await expect(page.getByRole('region', { name: 'Current ladder standings' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Display setup' }).click();
    const toggle = page.getByRole('switch', { name: 'Show ladder standings during play' });
    await toggle.focus();
    await toggle.press('Space');
    await expect(page).toHaveURL(/ladderStandings=1/);
    await page.keyboard.press('Escape');
    const rail = page.getByRole('region', { name: 'Current ladder standings' });
    await expect(rail).toContainText('Standings through round 2');
    await expect.poll(() => rail.getByRole('listitem').count()).toBeGreaterThan(3);
    await expect(rail).toContainText(longAlias);
    await expect(page.getByRole('region', { name: 'Transparent game capture area' })).toBeVisible();
    await ready(page);
    expect(await rail.evaluate((element) => element.scrollHeight <= element.clientHeight + 1)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath('ladder-gameplay.png') });
    await expect(page.locator('.broadcast-fighter b')).toHaveText(['0', '0']);
    const firstPageCount = await rail.getByRole('listitem').count();
    await page.clock.fastForward(10_100);
    await expect(rail.getByRole('listitem').first()).toContainText(order[firstPageCount]!.name);
    expect(firstPageCount).toBeGreaterThan(3);
    await page.reload();
    await expect.poll(() => rail.getByRole('listitem').count()).toBeGreaterThan(3);
    fixture.responses['eventOps.guests.overlayInvitation'] = {
      token: 'fixture-ladder-qr',
      expiresAt: null,
    };
    await page.goto(
      `/overlay/${PLAN_ID}?presentation=gameplay&camera=1&gameAspect=16:9&ladderStandings=1`,
    );
    const camera = page.getByRole('region', { name: 'Transparent camera capture area' });
    await expect(camera).toBeVisible();
    const qr = page.locator('.broadcast-guest-pass');
    await expect(qr).toBeVisible();
    await ready(page);
    const cameraBounds = (await camera.boundingBox())!;
    const qrBounds = (await qr.boundingBox())!;
    expect(cameraBounds.y).toBeGreaterThanOrEqual(qrBounds.y + qrBounds.height - 1);
    await expect.poll(() => rail.getByRole('listitem').count()).toBeGreaterThan(0);
    const visibleCount = await rail.getByRole('listitem').count();
    await expect(rail.locator('.broadcast-rail-rule')).toHaveText('LADDER');
    await expect(qr).toContainText('NO LOGIN REQUIRED');
    const railBounds = (await page.locator('.broadcast-rail').boundingBox())!;
    expect(cameraBounds.width).toBeGreaterThan(railBounds.width * 0.88);
    const onlyWholeRowsFit = () =>
      rail.locator('ol').evaluate((list) => {
        const bottom = list.getBoundingClientRect().top + list.clientHeight;
        return Array.from(list.children).every((row) => {
          const fits = row.getBoundingClientRect().bottom <= bottom + 0.5;
          return fits === !row.hasAttribute('data-overflow');
        });
      });
    await expect.poll(onlyWholeRowsFit).toBe(true);
    for (const row of await rail.getByRole('listitem').all()) {
      const bounds = (await row.boundingBox())!;
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(qrBounds.y + 1);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(cameraBounds.y + 1);
    }
    await page.screenshot({
      path: info.outputPath('ladder-gameplay-camera-qr.png'),
      omitBackground: true,
    });
    // OBS may resize the same browser source; no reload should be needed to refit the rail.
    const alternateWidth = width === 1920 ? 1280 : 1920;
    await page.setViewportSize({ width: alternateWidth, height: (alternateWidth * 9) / 16 });
    if (width === 1920) {
      await expect.poll(() => rail.getByRole('listitem').count()).toBeLessThan(visibleCount);
    } else {
      await expect.poll(() => rail.getByRole('listitem').count()).toBeGreaterThan(visibleCount);
    }
    await page.setViewportSize({ width, height: (width * 9) / 16 });
    // The existing rail can remain compact after a crowded resize; it should still fill its
    // available space, rather than restoring an earlier hard-coded row count.
    await expect
      .poll(() => rail.getByRole('listitem').count())
      .toBeGreaterThanOrEqual(visibleCount);
    await expect.poll(onlyWholeRowsFit).toBe(true);
    // A compact source with a tall camera may have no whole rows available. The rail
    // must remain opaque outside the actual camera and gameplay apertures.
    await page.setViewportSize({ width: 854, height: 480 });
    await page.goto(
      `/overlay/${PLAN_ID}?presentation=gameplay&camera=1&cameraAspect=9%3A16&gameAspect=16:9&ladderStandings=1`,
    );
    await expect(camera).toBeVisible();
    await expect(qr).toBeVisible();
    await ready(page);
    await expect(rail.getByRole('listitem')).toHaveCount(0);
    const emptyRail = (await page.locator('.broadcast-ladder-rail').boundingBox())!;
    const compactCamera = (await camera.boundingBox())!;
    const compactQr = (await qr.boundingBox())!;
    expect(compactCamera.y).toBeGreaterThanOrEqual(compactQr.y + compactQr.height - 1);
    expect(compactCamera.y + compactCamera.height).toBeLessThanOrEqual(480);
    const screenshot = await page.screenshot({
      path: info.outputPath('ladder-gameplay-compact-camera-qr.png'),
      omitBackground: true,
    });
    const samples = [
      [compactCamera.x + compactCamera.width / 2, compactCamera.y + compactCamera.height / 2],
      ...(emptyRail.height > 2 ? [[emptyRail.x + 2, emptyRail.y + emptyRail.height / 2]] : []),
    ];
    expect(
      await page.evaluate(
        async ({ png, samples }) => {
          const image = new Image();
          image.src = `data:image/png;base64,${png}`;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.width;
          canvas.height = image.height;
          const context = canvas.getContext('2d')!;
          context.drawImage(image, 0, 0);
          return samples.map(([x, y]) => context.getImageData(x!, y!, 1, 1).data[3]);
        },
        { png: screenshot.toString('base64'), samples },
      ),
    ).toEqual(emptyRail.height > 2 ? [0, 255] : [0]);
    await page.setViewportSize({ width, height: (width * 9) / 16 });
    const plan = (fixture.responses['eventOps.snapshot'] as { plan: { name: string } }).plan;
    const eventName = plan.name;
    plan.name = 'Harbour Western Sydney Annual Regional Tournament Championship · December edition';
    await page.reload();
    await expect(camera).toBeVisible();
    await expect(qr).toBeVisible();
    await ready(page);
    const tallCamera = (await camera.boundingBox())!;
    const tallQr = (await qr.boundingBox())!;
    expect(tallCamera.y).toBeGreaterThanOrEqual(tallQr.y + tallQr.height - 1);
    expect(tallCamera.y + tallCamera.height).toBeLessThanOrEqual((width * 9) / 16);
    expect(tallCamera.height).toBeGreaterThan(90);
    await page.screenshot({
      path: info.outputPath('ladder-gameplay-tall-camera-long-event.png'),
      omitBackground: true,
    });
    plan.name = eventName;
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
    await expect(page.getByText('Final qualification standings')).toBeVisible();
    await expect(page.getByText('Assigned brackets')).toBeVisible();
    await expect(ranking.locator('.intermission-ladder-name').first()).toHaveText(
      `${longAlias} · Withdrawn`,
    );
    await expect(ranking.locator('li > b').first()).toHaveText('1');
    await expect(ranking.locator('li small').first()).toBeInViewport({ ratio: 0.99 });
    await ready(page);
    await page.screenshot({ path: info.outputPath('ladder-confirmed-withdrawal.png') });
    expect(fixture.unexpected).toEqual([]);
  });
}

test('a shared ladder call appears on its selected stage and stays off other stations', async ({
  page,
}) => {
  const fixture = await mockEvent(page);
  const call = fixture.snapshot.matches.find((match) => match.status === 'playing')!;
  const other = fixture.snapshot.stations.find((station) => station.id !== call.stationId)!;
  Object.assign(call, { started: false, called: true, nativeRound: 3 });
  Object.assign(fixture.snapshot, {
    sharedDispatch: { active: 1, capacity: 8, overCapacity: 0 },
    qualification: [
      {
        division: call.division,
        poolIndex: call.poolIndex,
        kind: 'ladder',
        round: 3,
        rounds: 4,
        complete: false,
        played: 2,
        scheduled: 8,
        standings: [],
      },
    ],
  });
  await page.goto(`/overlay/${PLAN_ID}?station=${call.stationId}&presentation=auto`);
  await expect(page.locator('.broadcast-topline')).toContainText('PLAYING NOW');
  await expect(page.getByLabel('Current match')).toContainText(call.player1Name!);
  await page.goto(`/overlay/${PLAN_ID}?station=${other.id}&presentation=auto`);
  await expect(page.getByRole('region', { name: 'Tournament progress' })).toBeVisible();
  expect(fixture.unexpected).toEqual([]);
});
