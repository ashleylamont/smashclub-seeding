import { AxeBuilder } from '@axe-core/playwright';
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
) {
  await expect(game(page)).toBeVisible();
  await expect(camera(page)).toBeVisible();
  await ready(page);
  const gameBox = (await game(page).boundingBox())!;
  const cameraBox = (await camera(page).boundingBox())!;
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
  const between =
    gameBox.x + gameBox.width < cameraBox.x
      ? [Math.floor((gameBox.x + gameBox.width + cameraBox.x) / 2), centre(cameraBox)[1]!]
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

for (const [gameAspect, gameRatio] of Object.entries(games)) {
  test(`OBS fits ${gameAspect} gameplay with every camera ratio on the same 1080p canvas`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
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
    expect((await game(page).boundingBox())!.width).toBeGreaterThanOrEqual(previousGameBox!.width);
    expect(unexpected).toEqual([]);
  });
}

for (const [width, height] of [
  [854, 480],
  [1280, 720],
  [2560, 1080],
  [720, 1280],
  [390, 844],
]) {
  test(`OBS capture openings and score fit at ${width} × ${height}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height });
    const { match, unexpected } = await activeFixture(page);
    await page.goto(
      path({
        presentation: 'gameplay',
        controls: width === 390 ? 'preview' : '0',
        station: match.stationId!,
        gameAspect: '4:3',
        camera: '1',
        cameraAspect: '9:16',
      }),
    );
    await inspectScene(page, testInfo, 'two-openings', 4 / 3, 9 / 16);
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
      await cameraAspect.scrollIntoViewIfNeeded();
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
      });
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
      await page.reload();
      await expect(camera(page)).toBeVisible();
      await expect(camera(other)).toHaveCount(0);
      expect(new URL(other.url()).searchParams.get('captureWidth')).toBe('71');
      await other.close();
      await page.goto(copies[0]!);
      await expect(camera(page)).toBeVisible();
      await expect(trigger).toHaveCount(0);
      await expect(dialog).toHaveCount(0);
      expect(mediaRequests).toBe(0);
      expect(unexpected).toEqual([]);
    });
  });
}

test('the two openings survive an interruption and disappear together in automatic intermission', async ({
  page,
}, testInfo) => {
  await page.clock.install({ time: new Date('2026-10-04T00:00:00Z') });
  await page.setViewportSize({ width: 1280, height: 720 });
  const responses = { failure: false };
  const { match, snapshot, unexpected } = await activeFixture(page, responses);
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
  responses.failure = true;
  await expect
    .poll(async () => {
      await page.clock.runFor(2000);
      return interruption.isVisible();
    })
    .toBe(true);
  await inspectScene(page, testInfo, 'interrupted', 4 / 3, 1);
  await expect(page.locator('.broadcast-fighter b')).toHaveText(['1', '2']);

  responses.failure = false;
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
  const pixels = await capture(page, testInfo, 'automatic-intermission');
  expect(await pixels([centre(gameBox), centre(cameraBox)])).toEqual([255, 255]);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual(settings);

  await page.goto(path({ ...settings, presentation: 'gameplay' }));
  await expect(page.getByText('WAITING FOR A MATCH', { exact: true })).toBeVisible();
  await expect(page.locator('.broadcast-fighter b')).toHaveText(['—', '—']);
  await inspectScene(page, testInfo, 'waiting', 4 / 3, 1);
  expect(unexpected).toEqual([]);
});
