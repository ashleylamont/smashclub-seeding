import { AxeBuilder } from '@axe-core/playwright';
import { readObsQr } from './obsQr';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mockEvent, PLAN_ID, ready, type FixtureOptions } from './fixtures';

const game = (page: Page) => page.getByRole('region', { name: 'Transparent game capture area' });
const camera = (page: Page) =>
  page.getByRole('region', { name: 'Transparent camera capture area' });
const games = { '16:9': 16 / 9, '4:3': 4 / 3, '3:2': 3 / 2, '1:1': 1 };
const cameras = { '16:9': 16 / 9, '4:3': 4 / 3, '1:1': 1, '9:16': 9 / 16 };
const path = (params: Record<string, string>) =>
  `/overlay/${PLAN_ID}?${new URLSearchParams(params)}`;

async function activeFixture(page: Page, options?: FixtureOptions) {
  const fixture = await mockEvent(page, options);
  const match = fixture.snapshot.matches.find(({ status }) => status === 'playing')!;
  Object.assign(match, {
    player1Name: 'Alex with a long tournament alias / Emerald',
    player2Name: 'Chromatic Seas / Juniper with a long alias',
    player1Characters: ['mario', 'link'],
    player2Characters: ['samus', 'kirby'],
    score1: 1,
    score2: 2,
  });
  return { ...fixture, match };
}

type Bounds = NonNullable<Awaited<ReturnType<ReturnType<typeof game>['boundingBox']>>>;
const centre = (box: Bounds, x = 0.5, y = 0.5) => [
  Math.round(box.x + box.width * x),
  Math.round(box.y + box.height * y),
];
const intersects = (left: Bounds, right: Bounds) =>
  left.x < right.x + right.width &&
  right.x < left.x + left.width &&
  left.y < right.y + right.height &&
  right.y < left.y + left.height;

for (const [width, height] of [
  [1920, 1080],
  [1280, 720],
  [640, 360],
  [1280, 400],
  [1920, 200],
])
  test(`legacy OBS gameplay frame and scoreboard never overlap at ${width}×${height}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: width!, height: height! });
    const { match, unexpected } = await activeFixture(page);
    await page.goto(path({ presentation: 'gameplay', station: match.stationId!, controls: '0' }));
    await expect(game(page)).toBeVisible();
    await ready(page);
    const gameBox = (await game(page).boundingBox())!;
    const scoreboard = (await page.locator('.broadcast-matchup').boundingBox())!;
    const footer = (await page.locator('.broadcast-footer').boundingBox())!;
    for (const panel of await page.locator('.broadcast-fighter').all()) {
      const box = (await panel.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(scoreboard.y + scoreboard.height + 1);
      expect(intersects(box, gameBox)).toBe(false);
      for (const child of await panel.locator('strong, b, .character-icon').all()) {
        const childBox = (await child.boundingBox())!;
        expect(childBox.y).toBeGreaterThanOrEqual(box.y - 1);
        expect(childBox.y + childBox.height).toBeLessThanOrEqual(box.y + box.height + 1);
        expect(intersects(childBox, gameBox)).toBe(false);
      }
    }
    const versus = (await page.locator('.broadcast-match-versus').boundingBox())!;
    expect(versus.y).toBeGreaterThanOrEqual(scoreboard.y - 1);
    expect(intersects(versus, gameBox)).toBe(false);
    for (const corner of await page.locator('.capture-corner').all()) {
      const box = (await corner.boundingBox())!;
      expect(intersects(box, scoreboard)).toBe(false);
      expect(intersects(box, footer)).toBe(false);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width!);
      expect(box.y + box.height).toBeLessThanOrEqual(height!);
    }
    const pixels = await capture(page, info, 'legacy-gameplay-frame');
    expect(
      await pixels([
        [Math.ceil(gameBox.x + 1), Math.ceil(gameBox.y + 1)],
        [Math.floor(gameBox.x + gameBox.width - 2), Math.floor(gameBox.y + gameBox.height - 2)],
        centre(gameBox),
      ]),
    ).toEqual([255, 255, 0]);
    expect(unexpected).toEqual([]);
  });

async function capture(page: Page, testInfo: TestInfo, name: string) {
  const png = await page.screenshot({
    path: testInfo.outputPath(`${name}.png`),
    omitBackground: true,
  });
  return async (points: number[][]) =>
    page.evaluate(
      async ({ imageData, points }) => {
        const image = new Image();
        image.src = `data:image/png;base64,${imageData}`;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d')!;
        context.drawImage(image, 0, 0);
        return points.map(([x, y]) => context.getImageData(x!, y!, 1, 1).data[3]);
      },
      { imageData: png.toString('base64'), points },
    );
}

async function inspectScene(
  page: Page,
  testInfo: TestInfo,
  name: string,
  gameRatio: number,
  cameraRatio: number,
  minimumGameWidth?: number,
) {
  await expect(game(page)).toBeVisible();
  await expect(camera(page)).toBeVisible();
  await ready(page);
  const gameBox = (await game(page).boundingBox())!;
  const cameraBox = (await camera(page).boundingBox())!;
  const frameLabel = (await camera(page).getByText('Camera', { exact: true }).boundingBox())!;
  const scoreboard = (await page.locator('.broadcast-matchup').boundingBox())!;
  const footer = (await page.locator('.broadcast-footer').boundingBox())!;
  const viewport = page.viewportSize()!;
  for (const [box, ratio] of [
    [gameBox, gameRatio],
    [cameraBox, cameraRatio],
  ] as const) {
    expect(Math.abs(box.width - box.height * ratio)).toBeLessThan(1);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    expect(intersects(box, scoreboard)).toBe(false);
    expect(intersects(box, footer)).toBe(false);
  }
  expect(intersects(gameBox, cameraBox)).toBe(false);
  const rail = page.locator('.broadcast-rail');
  if (viewport.width >= viewport.height) {
    const railBox = (await rail.boundingBox())!;
    expect(cameraBox.x).toBeGreaterThan(railBox.x);
    expect(cameraBox.x + cameraBox.width).toBeLessThan(railBox.x + railBox.width);
    expect(cameraBox.y).toBeGreaterThanOrEqual(railBox.y);
    expect(cameraBox.y + cameraBox.height).toBeLessThanOrEqual(railBox.y + railBox.height);
    expect(cameraBox.x + cameraBox.width).toBeLessThan(gameBox.x);
    for (const item of await rail
      .locator(
        ':is(.broadcast-club, .broadcast-identity, .broadcast-recent-sets, .broadcast-progress, .broadcast-guest-pass):visible',
      )
      .all()) {
      const bounds = (await item.boundingBox())!;
      expect(intersects(cameraBox, bounds)).toBe(false);
      expect(intersects(frameLabel, bounds)).toBe(false);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(railBox.y + railBox.height);
    }
  } else {
    expect(cameraBox.y).toBeGreaterThan(gameBox.y + gameBox.height);
    expect(gameBox.width).toBeGreaterThanOrEqual(minimumGameWidth ?? viewport.width * 0.9);
  }
  for (const fighter of await page.locator('.broadcast-fighter').all()) {
    const panel = (await fighter.boundingBox())!;
    expect(intersects(gameBox, panel)).toBe(false);
    expect(intersects(cameraBox, panel)).toBe(false);
    const name = fighter.locator('strong');
    const alias = (await name.boundingBox())!;
    expect(alias.y + alias.height).toBeLessThanOrEqual(panel.y + panel.height);
    if (viewport.width >= 1920) {
      expect(
        await name.evaluate((element: HTMLElement) => {
          const clampedHeight = element.offsetHeight;
          element.style.webkitLineClamp = 'unset';
          const fits = element.offsetHeight === clampedHeight;
          element.style.removeProperty('-webkit-line-clamp');
          return fits;
        }),
      ).toBe(true);
    }
  }
  for (const corner of await game(page).locator('.capture-corner').all()) {
    const bounds = (await corner.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(gameBox.x - 1);
    expect(bounds.y).toBeGreaterThanOrEqual(gameBox.y - 1);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(gameBox.x + gameBox.width + 1);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(gameBox.y + gameBox.height + 1);
    expect(intersects(bounds, scoreboard)).toBe(false);
    expect(intersects(bounds, footer)).toBe(false);
  }
  const between =
    viewport.width >= viewport.height
      ? [Math.floor((cameraBox.x + cameraBox.width + gameBox.x) / 2), centre(cameraBox)[1]!]
      : [centre(cameraBox)[0]!, Math.floor((gameBox.y + gameBox.height + cameraBox.y) / 2)];
  const pixels = await capture(page, testInfo, name);
  expect(
    await pixels([
      centre(gameBox),
      centre(gameBox, 0.1, 0.1),
      centre(cameraBox),
      centre(cameraBox, 0.9, 0.9),
      between,
      centre(scoreboard, 0.3),
    ]),
  ).toEqual([0, 0, 0, 0, 255, 255]);
  if (viewport.width >= viewport.height) {
    const railPixel = [Math.floor(cameraBox.x / 2), centre(cameraBox)[1]!];
    expect(await pixels([railPixel])).toEqual([255]);
  }
  await expect(page.locator('video')).toHaveCount(0);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth === innerWidth &&
        document.documentElement.scrollHeight === innerHeight,
    ),
  ).toBe(true);
  return gameBox;
}

for (const [width, height] of [
  [1920, 1080],
  [390, 844],
]) {
  for (const [gameAspect, gameRatio] of Object.entries(games)) {
    test(`OBS fits ${gameAspect} gameplay with every camera ratio on the same ${width}×${height} canvas`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height });
      const { match, unexpected } = await activeFixture(page);
      const options = {
        presentation: 'gameplay',
        controls: '0',
        station: match.stationId!,
        gameAspect,
      };
      let previousGameBox: Bounds | undefined;
      for (const [cameraAspect, cameraRatio] of Object.entries(cameras)) {
        await page.goto(path({ ...options, camera: '1', cameraAspect }));
        await expect(page.locator('.broadcast-fighter strong')).toHaveText([
          match.player1Name!,
          match.player2Name!,
        ]);
        await expect(page.locator('.broadcast-fighter b')).toHaveText(['1', '2']);
        const currentGameBox = await inspectScene(
          page,
          testInfo,
          cameraAspect.replace(':', 'x'),
          gameRatio,
          cameraRatio,
        );
        if (previousGameBox) expect(currentGameBox).toEqual(previousGameBox);
        previousGameBox = currentGameBox;
      }
      await page.goto(path({ ...options, cameraAspect: '9:16' }));
      await expect(camera(page)).toHaveCount(0);
      const cameraOff = (await game(page).boundingBox())!;
      expect(cameraOff).toEqual(previousGameBox);
      if (width === 1920 && gameAspect === '16:9') expect(cameraOff.width).toBeGreaterThan(1490);
      expect(unexpected).toEqual([]);
    });
  }
}

for (const [width, height] of [
  [640, 360],
  [854, 480],
  [1280, 720],
  [2560, 1080],
  [720, 1280],
  [390, 844],
  [390, 640],
]) {
  test(`OBS capture openings and score fit at ${width} × ${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    const { match, unexpected } = await activeFixture(page);
    const gameAspect = height === 640 ? '16:9' : '4:3';
    await page.goto(
      path({
        presentation: 'gameplay',
        controls: width === 390 ? 'preview' : '0',
        station: match.stationId!,
        gameAspect,
        camera: '1',
        cameraAspect: '9:16',
      }),
    );
    await inspectScene(page, testInfo, 'two-openings', games[gameAspect], 9 / 16);
    expect(unexpected).toEqual([]);
  });
}

for (const [height, minimumGameWidth] of [
  [640, 230],
  [450, 80],
]) {
  test(`square gameplay gets the available height in a 390×${height} portrait preview`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 390, height });
    const { match, unexpected } = await activeFixture(page);
    await page.goto(
      path({
        controls: 'preview',
        presentation: 'gameplay',
        station: match.stationId!,
        gameAspect: '1:1',
        camera: '1',
        cameraAspect: '9:16',
      }),
    );
    await inspectScene(
      page,
      testInfo,
      'square-game-and-portrait-camera',
      1,
      9 / 16,
      minimumGameWidth,
    );
    expect(unexpected).toEqual([]);
  });
}

for (const [theme, width, height] of [
  ['light', 390, 844],
  ['light', 1440, 900],
  ['dark', 390, 844],
  ['dark', 1440, 900],
] as const) {
  test.describe(`Display setup capture controls in ${theme}`, () => {
    test.use({ hasTouch: width === 390, isMobile: width === 390 });
    test(`configures and copies independent capture URLs by keyboard at ${width}px`, async ({
      page,
      context,
    }, testInfo) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
      const { unexpected } = await activeFixture(page);
      const copies: string[] = [];
      let mediaRequests = 0;
      await page.exposeFunction('recordCaptureCopy', (value: string) => copies.push(value));
      await page.exposeFunction('recordMediaRequest', () => mediaRequests++);
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'clipboard', {
          value: { writeText: Reflect.get(window, 'recordCaptureCopy') },
        });
        Object.defineProperty(navigator, 'mediaDevices', {
          value: {
            getUserMedia: Reflect.get(window, 'recordMediaRequest'),
            getDisplayMedia: Reflect.get(window, 'recordMediaRequest'),
            enumerateDevices: Reflect.get(window, 'recordMediaRequest'),
          },
        });
      });
      const preview = path({
        controls: 'preview',
        presentation: 'gameplay',
        captureWidth: '71',
        captureHeight: '70',
      });
      await page.goto(preview);
      const other = await context.newPage();
      await activeFixture(other);
      await other.goto(preview);

      const trigger = page.getByRole('button', { name: 'Display setup' });
      if (width === 390) await trigger.tap();
      else await trigger.press('Enter');
      const dialog = page.getByRole('dialog', { name: 'Display setup' });
      const gameAspect = dialog.getByRole('combobox', { name: 'Gameplay aspect ratio' });
      await gameAspect.press('Enter');
      await expect(page.getByRole('option', { name: 'Existing custom dimensions' })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: '16:9', exact: true })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: '4:3', exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(gameAspect).toHaveAttribute('data-value', '4:3');
      const showCamera = dialog.getByRole('switch', { name: 'Camera opening' });
      await expect(showCamera).not.toBeChecked();
      if (width === 390) await showCamera.tap();
      else await showCamera.press('Space');
      const cameraAspect = dialog.getByRole('combobox', { name: 'Camera aspect ratio' });
      await cameraAspect.press('Enter');
      await expect(page.getByRole('option', { name: '16:9', exact: true })).toBeFocused();
      await page.keyboard.press('End');
      await expect(page.getByRole('option', { name: '9:16', exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(cameraAspect).toHaveAttribute('data-value', '9:16');
      const cameraSize = dialog.getByRole('combobox', { name: 'Camera size' });
      await cameraSize.press('Enter');
      await expect(page.getByRole('option', { name: 'Standard' })).toBeFocused();
      await page.keyboard.press('End');
      await expect(page.getByRole('option', { name: 'Large on landscape sources' })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(cameraSize).toHaveAttribute('data-value', 'large');
      await dialog.getByRole('switch', { name: 'Club and event name' }).press('Space');
      await dialog.getByRole('switch', { name: 'Sets completed' }).press('Space');
      const results = dialog.getByRole('combobox', { name: 'Recent results list' });
      await results.press('Enter');
      await expect(page.getByRole('option', { name: 'Sidebar when it fits' })).toBeFocused();
      await page.keyboard.press('End');
      await expect(page.getByRole('option', { name: 'Hide list' })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(results).toHaveAttribute('data-value', 'hidden');
      await results.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath('capture-layout-settings.png') });
      expect(
        (
          await new AxeBuilder({ page })
            .include('.overlay-setup')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
      const copy = dialog.getByRole('button', { name: 'Copy OBS source URL' });
      await copy.press('Enter');
      await expect(dialog.getByText('OBS source URL copied.')).toBeVisible();
      expect(Object.fromEntries(new URL(copies[0]!).searchParams)).toEqual({
        controls: '0',
        presentation: 'gameplay',
        gameAspect: '4:3',
        camera: '1',
        cameraAspect: '9:16',
        cameraSize: 'large',
        eventIdentity: '0',
        eventProgress: '0',
        recentResults: 'hidden',
      });
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
      await page.reload();
      await expect(camera(page)).toBeVisible();
      await expect(camera(other)).toHaveCount(0);
      expect(new URL(other.url()).searchParams.get('captureWidth')).toBe('71');
      await expect(other.locator('.broadcast-identity')).toBeVisible();
      await other.close();
      await page.goto(copies[0]!);
      await expect(camera(page)).toBeVisible();
      await expect(page.locator('.event-overlay')).toHaveAttribute('data-camera', 'large');
      await expect(page.locator('.broadcast-identity')).toHaveCount(0);
      await expect(page.getByRole('progressbar', { name: 'Sets completed' })).toHaveCount(0);
      await expect(page.getByLabel('Recent resolved sets')).toHaveCount(0);
      await expect(page.getByLabel('Recent match outcomes')).toBeHidden();
      await expect(trigger).toHaveCount(0);
      await expect(dialog).toHaveCount(0);
      expect(mediaRequests).toBe(0);
      expect(unexpected).toEqual([]);
    });
  });
}

test('a landscape camera source shows two recent cards above the camera without a second ticker', async ({
  page,
}, testInfo) => {
  await page.clock.install({ time: new Date('2026-10-04T00:00:00Z') });
  await page.setViewportSize({ width: 1920, height: 1080 });
  const { match, unexpected } = await activeFixture(page);
  await page.goto(
    path({
      presentation: 'gameplay',
      controls: '0',
      station: match.stationId!,
      recent: '2',
      gameAspect: '16:9',
      camera: '1',
      cameraAspect: '16:9',
    }),
  );

  const rail = page.locator('.broadcast-rail');
  const cards = rail.getByLabel('Recent resolved sets');
  await expect(cards).toBeVisible();
  await expect(cards.getByRole('article')).toHaveCount(2);
  await expect(page.getByLabel('Recent match outcomes')).toBeHidden();
  const cameraBox = (await camera(page).boundingBox())!;
  const progress = (await rail.getByRole('progressbar').boundingBox())!;
  expect(cameraBox.y).toBeGreaterThan(progress.y + progress.height);
  expect(cameraBox.y + cameraBox.height).toBeGreaterThan(1040);
  await inspectScene(page, testInfo, 'rail-results-and-camera', 16 / 9, 16 / 9);

  Object.assign(match, {
    status: 'complete',
    outcome: 'played',
    winnerId: match.player2Id,
    resultUpdatedAt: '2026-10-04T23:00:00Z',
  });
  await page.clock.runFor(5100);
  await expect(cards).toContainText(match.player2Name!);
  const notice = page.getByTestId('broadcast-result-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('FINISHED');
  await expect(page.getByLabel('Recent match outcomes')).toBeHidden();

  expect(unexpected).toEqual([]);
});

test('the left camera opening fits alongside event identity, progress and an available guest QR', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const { match, snapshot, responses, unexpected } = await activeFixture(page);
  snapshot.plan.name = 'Tech In Place Invitational · October tournament night';
  const [poolResult, otherResult] = snapshot.matches.filter((item) => item.status === 'complete');
  if (!poolResult || !otherResult) throw new Error('Expected two completed sets in the fixture');
  Object.assign(poolResult, {
    division: match.division,
    poolIndex: match.poolIndex,
    player1Name: 'Pool winner',
    player2Name: 'Pool opponent',
    resultUpdatedAt: '2026-12-06T01:00:00Z',
  });
  Object.assign(otherResult, {
    player1Name: 'Other pool winner',
    resultUpdatedAt: '2026-12-06T01:01:00Z',
  });
  responses['eventOps.guests.overlayInvitation'] = {
    token: 'fixture-guest-invitation',
    expiresAt: null,
  };
  const settings = {
    presentation: 'gameplay',
    controls: '0',
    station: match.stationId!,
    pool: `${match.division}:${match.poolIndex}`,
    recent: '1',
    gameAspect: '16:9',
    camera: '1',
    cameraAspect: '9:16',
  };
  await page.goto(path(settings));
  const rail = page.locator('.broadcast-rail');
  await expect(rail.getByRole('img', { name: 'Scan to report a match score' })).toBeVisible();
  await expect(rail.getByRole('heading', { name: 'TECH IN PLACE INVITATIONAL' })).toBeVisible();
  await expect(rail.getByRole('progressbar', { name: 'Sets completed' })).toBeVisible();
  await expect(rail.getByLabel('Recent resolved sets')).toBeHidden();
  const ticker = page.getByLabel('Recent match outcomes');
  await expect(ticker.locator('.broadcast-recent-item')).toHaveCount(1);
  await expect(ticker).toContainText('Pool winner');
  await inspectScene(page, testInfo, 'guest-qr-and-camera', 16 / 9, 9 / 16);

  await page.setViewportSize({ width: 640, height: 360 });
  await page.reload();
  const compactQr = rail.getByRole('img', { name: 'Scan to report a match score' });
  await expect(compactQr).toBeVisible();
  expect((await compactQr.boundingBox())!.width).toBeGreaterThanOrEqual(64);
  await expect(camera(page)).toBeVisible();
  expect((await camera(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(rail.getByLabel('Recent resolved sets')).toBeHidden();
  await expect(ticker).toContainText('Pool winner');
  await inspectScene(page, testInfo, 'compact-rail-qr-and-camera', 16 / 9, 9 / 16);

  await page.setViewportSize({ width: 1920, height: 1080 });
  const cards = rail.getByLabel('Recent resolved sets');
  await expect(cards).toBeVisible();
  await expect(cards.getByRole('article')).toHaveCount(1);
  await expect(cards).toContainText('Pool winner');
  await expect(ticker).toBeHidden();
  const qr = (await rail.getByRole('img', { name: 'Scan to report a match score' }).boundingBox())!;
  expect((await camera(page).boundingBox())!.y).toBeGreaterThan(qr.y + qr.height);
  await inspectScene(page, testInfo, 'tall-rail-results-guest-qr-and-camera', 16 / 9, 9 / 16);

  await page.setViewportSize({ width: 720, height: 1280 });
  await page.goto(path({ ...settings, gameAspect: '4:3', camera: '0' }));
  await expect(rail.getByLabel('Recent resolved sets')).toBeHidden();
  await expect(camera(page)).toHaveCount(0);
  await expect(ticker.locator('.broadcast-recent-item')).toHaveCount(1);
  await expect(ticker).toContainText('Pool winner');
  expect(unexpected).toEqual([]);
});

test('long forfeit results and guest QR leave a usable portrait camera in the landscape rail', async ({
  page,
}, testInfo) => {
  const { match, snapshot, responses, unexpected } = await activeFixture(page);
  snapshot.plan.name = 'Tech In Place Invitational · October tournament night';
  responses['eventOps.guests.overlayInvitation'] = {
    token: 'fixture-guest-invitation',
    expiresAt: null,
  };
  const forfeits = snapshot.matches.filter((item) => item.status === 'complete').slice(0, 2);
  expect(forfeits).toHaveLength(2);
  for (const [index, result] of forfeits.entries()) {
    Object.assign(result, {
      outcome: 'forfeit',
      winnerId: result.player1Id,
      player1Name: 'Alexandria with a long tournament alias / Emerald Feather',
      player2Name: 'Chromatic Seas / Juniper with a long tournament alias',
      resultUpdatedAt: `2026-12-06T01:0${index}:00Z`,
    });
  }
  const source = path({
    presentation: 'gameplay',
    controls: '0',
    station: match.stationId!,
    recent: '2',
    gameAspect: '16:9',
    camera: '1',
    cameraAspect: '9:16',
  });
  const rail = page.locator('.broadcast-rail');
  const cards = rail.getByLabel('Recent resolved sets');
  const ticker = page.getByLabel('Recent match outcomes');

  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(source);
  await expect(rail.getByRole('img', { name: 'Scan to report a match score' })).toBeVisible();
  expect((await camera(page).boundingBox())!.height).toBeGreaterThanOrEqual(96);
  await expect(cards).toBeHidden();
  await expect(ticker.locator('.broadcast-recent-item')).toHaveCount(2);
  await expect(ticker).toContainText('forfeits');
  await inspectScene(page, testInfo, 'room-for-camera-and-qr-at-900p', 16 / 9, 9 / 16);

  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.reload();
  await expect(rail.getByRole('img', { name: 'Scan to report a match score' })).toBeVisible();
  expect((await camera(page).boundingBox())!.height).toBeGreaterThanOrEqual(96);
  await expect(cards).toBeVisible();
  const articles = cards.getByRole('article');
  await expect(articles).toHaveCount(2);
  for (const card of await articles.all()) {
    await expect(card.getByText('Forfeit', { exact: true })).toBeVisible();
    await expect(card.getByText('Advances', { exact: true })).toBeVisible();
  }
  await expect(ticker).toBeHidden();
  await inspectScene(page, testInfo, 'room-for-cards-camera-and-qr-at-1080p', 16 / 9, 9 / 16);
  expect(unexpected).toEqual([]);
});

for (const [width, height] of [
  [1920, 1080],
  [1280, 720],
  [640, 360],
]) {
  test(`the large camera stays aligned with or without the reporting QR at ${width}×${height}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height });
    const { match, snapshot, responses, unexpected } = await activeFixture(page);
    snapshot.plan.name = 'Tech In Place Invitational · December tournament night';
    responses['eventOps.guests.overlayInvitation'] = {
      token: 'fixture-guest-invitation',
      expiresAt: null,
    };
    const source = {
      controls: '0',
      presentation: 'gameplay',
      station: match.stationId!,
      gameAspect: '16:9',
      camera: '1',
      cameraAspect: '9:16',
      cameraSize: 'large',
    };
    await page.goto(path(source));
    const qr = page.getByRole('img', { name: 'Scan to report a match score' });
    await expect(qr).toBeVisible();
    expect((await qr.boundingBox())!.width).toBeGreaterThanOrEqual(64);
    const gameBox = await inspectScene(page, testInfo, 'large-camera-and-qr', 16 / 9, 9 / 16);
    expect(await readObsQr(qr)).toBe(
      new URL(`/play/${PLAN_ID}#token=fixture-guest-invitation`, page.url()).href,
    );
    const cameraBox = (await camera(page).boundingBox())!;
    expect(cameraBox.height).toBeGreaterThanOrEqual(height * 0.24);
    await expect(page.getByLabel('Recent match outcomes')).toBeVisible();
    await expect(page.getByLabel('Recent resolved sets')).toBeHidden();

    await page.goto(path({ ...source, guestQr: '0', recentResults: 'ticker' }));
    await expect(qr).toHaveCount(0);
    await expect(page.getByLabel('Recent match outcomes')).toBeVisible();
    await expect(page.getByLabel('Recent resolved sets')).toHaveCount(0);
    await ready(page);
    expect(await camera(page).boundingBox()).toEqual(cameraBox);
    expect(await game(page).boundingBox()).toEqual(gameBox);
    expect(unexpected).toEqual([]);
  });
}

test('the two openings survive an interruption and disappear together in automatic intermission', async ({
  page,
}, testInfo) => {
  await page.clock.install({ time: new Date('2026-10-04T00:00:00Z') });
  await page.setViewportSize({ width: 1280, height: 720 });
  const network = { failure: false };
  const { match, snapshot, responses, unexpected } = await activeFixture(page, network);
  responses['eventOps.guests.overlayInvitation'] = {
    token: 'fixture-guest-invitation',
    expiresAt: null,
  };
  const station = snapshot.stations.find((station) => station.id === match.stationId)!;
  const settings = {
    station: station.id,
    presentation: 'auto',
    controls: '0',
    gameAspect: '4:3',
    camera: '1',
    cameraAspect: '1:1',
  };
  await page.goto(path(settings));
  await expect(camera(page)).toBeVisible();
  const gameBox = (await game(page).boundingBox())!;
  const cameraBox = (await camera(page).boundingBox())!;
  const interruption = page.getByText('Connection interrupted · last received scores', {
    exact: true,
  });
  network.failure = true;
  await expect
    .poll(async () => {
      await page.clock.runFor(2000);
      return interruption.isVisible();
    })
    .toBe(true);
  await expect(page.locator('.broadcast-topline')).toContainText('CONNECTION INTERRUPTED');
  await expect(page.locator('.broadcast-topline')).not.toContainText('PLAYING NOW');
  await inspectScene(page, testInfo, 'interrupted', 4 / 3, 1);
  await expect(page.locator('.broadcast-fighter b')).toHaveText(['1', '2']);

  network.failure = false;
  Object.assign(match, {
    status: 'complete',
    outcome: 'played',
    winnerId: match.player2Id,
  });
  Object.assign(station, { currentMatchId: null, status: 'free' });
  const progress = page.getByRole('region', { name: 'Tournament progress', exact: true });
  await expect
    .poll(async () => {
      await page.clock.runFor(2000);
      return progress.isVisible();
    })
    .toBe(true);
  await expect(interruption).toHaveCount(0);
  await expect(game(page)).toBeHidden();
  await expect(camera(page)).toBeHidden();
  const qr = progress.getByRole('img', { name: 'Scan to report a match score' });
  await expect(qr).toBeVisible();
  expect(await readObsQr(qr)).toBe(
    new URL(`/play/${PLAN_ID}#token=fixture-guest-invitation`, page.url()).href,
  );
  const pixels = await capture(page, testInfo, 'automatic-intermission');
  expect(await pixels([centre(gameBox), centre(cameraBox)])).toEqual([255, 255]);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual(settings);

  await page.goto(path({ ...settings, guestQr: '0' }));
  await expect(progress).toBeVisible();
  await expect(qr).toHaveCount(0);
  const publicQr = progress.getByRole('img', { name: 'Scan to view the event' });
  expect(await readObsQr(publicQr)).toBe(new URL(`/play/${PLAN_ID}`, page.url()).href);

  await page.goto(path({ ...settings, presentation: 'gameplay' }));
  await expect(page.getByText('WAITING FOR A MATCH', { exact: true })).toBeVisible();
  await expect(page.locator('.broadcast-fighter b')).toHaveText(['—', '—']);
  await inspectScene(page, testInfo, 'waiting', 4 / 3, 1);
  expect(unexpected).toEqual([]);
});
