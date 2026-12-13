import { expect, test } from '@playwright/test';
import { mockEvent, PLAN_ID, PLAYER_NAME } from './fixtures';

test('diagnostics omit player, input, URL and log contents and never send replay', async ({
  page,
}) => {
  const bodies: string[] = [];
  await mockEvent(page, { role: 'player', realTime: true });
  await page.route('**/monitoring.json', (route) =>
    route.fulfill({
      json: {
        environment: 'development',
        dsn: 'https://0123456789abcdef@monitor.invalid/1',
      },
    }),
  );
  await page.route('https://monitor.invalid/**', (route) => {
    bodies.push(route.request().postDataBuffer()?.toString() ?? '');
    return route.fulfill({ json: {}, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.goto(`/play/${PLAN_ID}?redact=private-query#private-fragment`);
  await expect(page.getByRole('region', { name: 'Your next match' })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean(window.sessionStorage && (window as Window & { __SENTRY__?: unknown }).__SENTRY__),
      ),
    )
    .toBe(true);
  await page.evaluate(() => {
    const button = document.createElement('button');
    button.dataset.alias = 'private-alias';
    button.textContent = 'private-name';
    document.body.appendChild(button);
    button.click();
    console.warn('private-console');
    window.dispatchEvent(
      new ErrorEvent('error', { error: new Error('private-message'), message: 'private-message' }),
    );
  });
  await page.getByRole('combobox', { name: 'Find your matches' }).fill('private-input');
  await expect
    .poll(() => bodies.some((body) => body.includes('Unexpected application error')), {
      timeout: 18000,
    })
    .toBe(true);
  const sent = bodies.join('\n');
  expect(sent.includes('Unexpected application error')).toBe(true);
  const event = sent
    .split('\n')
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .find((item) => item?.exception);
  expect(event).toMatchObject({
    release: expect.stringMatching(/^nemesis@\d+\.\d+\.\d+$/),
    tags: {
      runtime: 'web',
      surface: '/play',
      viewport: 'large',
      connection: 'online',
      tab: 'visible',
    },
  });
  expect(sent).not.toMatch(/ui\.click|replay_recording|replay_event/);
  for (const sensitive of [
    'private-',
    PLAN_ID,
    PLAYER_NAME,
    'local-fixture',
    'alex@example.test',
  ]) {
    expect(sent.includes(sensitive), sensitive).toBe(false);
  }
});

for (const theme of ['light', 'dark'] as const) {
  for (const width of [390, 1440]) {
    test(`privacy notice is keyboard accessible in ${theme} at ${width}px`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: theme });
      await mockEvent(page);
      await page.goto('/changelog');
      const link = page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' });
      await link.press('Enter');
      await expect(page.getByRole('heading', { name: 'Privacy' })).toBeVisible();
      await expect(page.getByText(/We don’t record session replays/)).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: testInfo.outputPath('privacy.png'), fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      const { AxeBuilder } = await import('@axe-core/playwright');
      expect((await new AxeBuilder({ page }).include('main').analyze()).violations).toEqual([]);
    });
  }
}
