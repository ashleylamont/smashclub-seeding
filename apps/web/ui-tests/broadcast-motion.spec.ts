import { expect, test, type Page } from '@playwright/test';
import { mockEvent, PLAN_ID, ready } from './fixtures';
import { readObsQr } from './obsQr';

const path = `/overlay/${PLAN_ID}`;

async function frame(page: Page, milliseconds: number) {
  return page.evaluate((time) => {
    const effects = document
      .getAnimations()
      .filter(
        (a): a is CSSAnimation =>
          a instanceof CSSAnimation &&
          /^(broadcast-point|intermission-(arrival|score-land|ribbon|veil|make-room|cut|settle))/.test(
            a.animationName,
          ),
      );
    for (const effect of effects) {
      effect.pause();
      effect.currentTime = time;
    }
    // Keep the neighbouring cards on the same timeline as the CSS spotlight.
    for (const card of document.querySelectorAll('.intermission-recent-card')) {
      for (const shift of card.getAnimations()) {
        if (!(shift instanceof CSSAnimation)) shift.currentTime = time;
      }
    }
    return effects.map((a) => a.animationName);
  }, milliseconds);
}

async function poll(page: Page) {
  const updated = page.waitForResponse((response) => response.url().includes('eventOps.snapshot'));
  await page.clock.fastForward(5100);
  await updated;
}

test('OBS animates a point inside its own nameplate, once per score change', async ({
  page,
}, info) => {
  const { snapshot, unexpected } = await mockEvent(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install();
  const match = snapshot.matches.find(({ status }) => status === 'playing')!;
  Object.assign(match, {
    score1: 0,
    score2: 0,
    player1Characters: ['link'],
    player2Characters: ['samus'],
    player1Name: 'Alex with a long tournament alias / Emerald',
  });
  await page.goto(`${path}?station=${match.stationId}&camera=1&controls=0`);
  const left = page.locator('.broadcast-fighter-one b');
  const right = page.locator('.broadcast-fighter-two b');
  await expect(left).toHaveText('0');
  await ready(page);
  await expect(page.locator('.broadcast-fighter-one .broadcast-portrait')).toHaveAttribute(
    'alt',
    'Mains Link',
  );
  await expect(page.locator('.broadcast-fighter-two .broadcast-portrait')).toHaveJSProperty(
    'complete',
    true,
  );
  const aperture = page.getByLabel('Transparent game capture area');
  const camera = page.getByLabel('Transparent camera capture area');
  const bounds = await aperture.boundingBox();
  const cameraBounds = await camera.boundingBox();
  expect(bounds).not.toBeNull();
  expect(cameraBounds).not.toBeNull();
  await expect(page.locator('.broadcast-fighter [data-change]')).toHaveCount(0);
  await page.addStyleTag({
    content:
      '.broadcast-fighter b::before, .broadcast-fighter b span{animation-play-state:paused!important}',
  });
  match.score1 = 1;
  await poll(page);
  await expect(left).toHaveText('1');
  expect(await frame(page, 270)).toContain('broadcast-point-sweep');
  expect(await aperture.boundingBox()).toEqual(bounds);
  expect(await camera.boundingBox()).toEqual(cameraBounds);
  expect(await right.getAttribute('data-change')).toBeNull();
  await page.screenshot({ path: info.outputPath('point.png'), omitBackground: true });
  await page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.playState === 'paused')
      .forEach((a) => a.finish()),
  );
  await poll(page);
  expect(await frame(page, 270)).toEqual([]);
  Object.assign(snapshot, {
    broadcastSides: {
      [match.stationId!]: {
        matchId: match.id,
        player1Id: match.player1Id,
        player2Id: match.player2Id,
        matchRevision: match.revision,
        swapped: true,
        revision: 1,
      },
    },
  });
  await poll(page);
  await expect(right).toHaveText('1');
  await expect(page.locator('.broadcast-fighter [data-change]')).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  match.score1 = 2;
  await poll(page);
  await expect(right).toHaveText('2');
  expect(await frame(page, 270)).toEqual([]);
  expect(unexpected).toEqual([]);
});

test('new intermission scores land once, preserving the QR while the board turns', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'light' });
  const { snapshot, responses, unexpected } = await mockEvent(page, { idle: true });
  await page.clock.install();
  const base = snapshot.matches.find((m) => m.player1Id && m.player2Id)!;
  const result = (index: number) => ({
    ...base,
    id: `set-${index}`,
    label: `Round 2 · Set ${index}`,
    status: 'complete',
    outcome: 'played',
    player1Name: 'Ice C',
    player2Name: 'Dark P',
    player1Characters: ['ness'],
    player2Characters: ['dark-pit'],
    score1: 1,
    score2: 2,
    winnerId: base.player2Id,
    resultUpdatedAt: new Date(1800000000000 + index * 1000).toISOString(),
  });
  const matches = Array.from({ length: 8 }, (_, i) => result(i));
  responses['eventOps.snapshot'] = {
    ...snapshot,
    publicCode: 1000427,
    nativeBrackets: [],
    matches,
  };
  await page.goto(`${path}?presentation=auto&controls=0&cycleSeconds=60`);
  const first = page.locator('.intermission-recent-card').first();
  await expect(first).toHaveAttribute('data-match-id', 'set-7');
  await ready(page);
  expect(await first.getAttribute('data-arrival')).toBeNull();
  const qr = page.getByRole('img', { name: 'Scan to view the event' });
  const bounds = await qr.boundingBox();
  await page.addStyleTag({
    content:
      '.intermission-content, .intermission-wipe::before,.intermission-wipe::after,.intermission-recent-card,.intermission-recent-card::before,.intermission-recent-score,.intermission-recent-players::before{animation-play-state:paused!important}',
  });
  matches.push(result(8));
  await poll(page);
  await expect(first).toHaveAttribute('data-match-id', 'set-8');
  expect(await frame(page, 800)).toContain('intermission-arrival');
  const spot = await first.boundingBox();
  expect(spot!.y).toBeGreaterThan(bounds!.y + bounds!.height);
  expect(spot!.width).toBeGreaterThan(400);
  await page.screenshot({ path: info.outputPath('arrival.png') });
  await page.evaluate(() =>
    document
      .getAnimations()
      .filter((a) => a.playState === 'paused')
      .forEach((a) => a.finish()),
  );
  await poll(page);
  expect(
    await first.evaluate(
      (card) => card.getAnimations().filter((a) => a.playState !== 'finished').length,
    ),
  ).toBe(0);
  await page.keyboard.press('ArrowRight');
  await expect(first).toHaveCount(0);
  expect(await frame(page, 170)).toContain('intermission-cut');
  await page.screenshot({ path: info.outputPath('wipe.png') });
  expect(await qr.boundingBox()).toEqual(bounds);
  expect(await readObsQr(qr)).toBe(new URL('/e/1000427', page.url()).href);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('ArrowLeft');
  await expect(first).toHaveAttribute('data-match-id', 'set-8');
  matches.push(result(9));
  await poll(page);
  await expect(first).toHaveAttribute('data-match-id', 'set-9');
  expect(await frame(page, 170)).toEqual([]);
  expect(unexpected).toEqual([]);
});
