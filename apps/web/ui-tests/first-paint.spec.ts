import { expect, test } from '@playwright/test';
import { mockEvent, ready } from './fixtures';

for (const theme of ['dark', 'light'] as const) {
  test(`first paint matches the mounted app with pinned ${theme}`, async ({ page }, info) => {
    await mockEvent(page);
    await page.emulateMedia({ colorScheme: theme === 'dark' ? 'light' : 'dark' });
    await page.addInitScript((mode) => {
      localStorage.setItem('smashclub:theme', mode);
      localStorage.setItem('nemesis.smashmas', 'on');
    }, theme);

    // Hold the module graph, including the hashed entry point in preview builds.
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/*', async (route) => {
      if (route.request().resourceType() === 'script') await waiting;
      await route.fallback();
    });
    const background = () =>
      page.locator('body').evaluate((body) => getComputedStyle(body).backgroundColor);
    try {
      await page.goto('/login', { waitUntil: 'commit' });
      await page.locator('#root:empty').waitFor({ state: 'attached' });
      await ready(page);
      await page.screenshot({ path: info.outputPath('first-paint.png') });
      const first = await background();
      expect(first).toBe(theme === 'dark' ? 'rgb(16, 17, 22)' : 'rgb(245, 242, 233)');
      release();
      await page.locator('.app-shell[data-smashmas]').waitFor();
      expect(await background()).toBe(first);
      await expect(page.locator('html')).toHaveCSS('color-scheme', theme);
    } finally {
      release();
    }
  });
}

test('admin and public pages keep their controls and field when decorations are off', async ({
  page,
}, info) => {
  await mockEvent(page, { role: 'admin' });
  await page.addInitScript(() => localStorage.setItem('nemesis.smashmas', 'off'));
  await page.goto('/ui');
  const primary = page.getByRole('button', { name: 'Confirm result' });
  await expect(primary).toBeVisible();
  const field = await page.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor);
  const fill = await primary.evaluate((el) => getComputedStyle(el).backgroundColor);
  const radius = await primary.evaluate((el) => getComputedStyle(el).borderRadius);
  expect(radius).toBe('4px');
  await expect(primary).not.toHaveCSS('box-shadow', 'none');
  await page.goto('/admin/players');
  await expect(page.getByRole('button', { name: 'New player' })).toHaveCSS('border-radius', radius);
  await expect(page.getByRole('button', { name: 'New player' })).toHaveCSS(
    'background-color',
    fill,
  );
  await expect(page.locator('body')).toHaveCSS('background-color', field);
  await expect(page.locator('.smashmas-lights')).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(
    page
      .getByRole('navigation', { name: 'Admin sections' })
      .getByRole('link', { name: 'Players', exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await ready(page);
  await page.screenshot({ path: info.outputPath('registry.png'), fullPage: true });
});
