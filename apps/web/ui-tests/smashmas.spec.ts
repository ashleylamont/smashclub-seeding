import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { mockEvent, PLAN_ID, PLAYER_NAME, ready } from './fixtures';
import { chooseOption } from '../test-support/controls';

for (const width of [1280, 1920])
  test(`Smashmas intermission ${width}`, async ({ page }, info) => {
    const { unexpected } = await mockEvent(page);
    await page.setViewportSize({ width, height: (width * 9) / 16 });
    await page.addInitScript(() =>
      Object.defineProperty(navigator, 'clipboard', { value: undefined }),
    );
    await page.goto(`/overlay/${PLAN_ID}?presentation=progress&setup=1`);
    await chooseOption(page.getByRole('combobox', { name: 'Intermission decorations' }), 'on');
    await expect(page).toHaveURL(/smashmas=on/);
    await page.getByRole('button', { name: 'Copy OBS source URL' }).click();
    const source = page.getByRole('textbox', { name: 'OBS source URL' });
    await expect(source).toHaveValue(/smashmas=on/);
    await page.goto(await source.inputValue());
    await expect(page.getByRole('button', { name: 'Display setup' })).toHaveCount(0);
    await expect(page.locator('.broadcast-intermission .smashmas-hat')).toBeVisible();
    await ready(page);
    await page.screenshot({ path: info.outputPath('intermission.png') });
    await page.goto(`/overlay/${PLAN_ID}?presentation=gameplay&smashmas=on`);
    await expect(page.locator('.broadcast-matchup')).toBeVisible();
    await expect(page.locator('.smashmas-hat')).toHaveCount(0);
    expect(unexpected).toEqual([]);
  });

test('Smashmas stays still during score entry and switching it off preserves the draft', async ({
  page,
}, info) => {
  const { unexpected, submissions } = await mockEvent(page, { role: 'player' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => localStorage.setItem('nemesis.smashmas', 'on'));
  await page.goto(`/play/${PLAN_ID}`);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  const score = page
    .locator('article.ops-match')
    .filter({ hasText: PLAYER_NAME })
    .first()
    .getByRole('spinbutton')
    .first();
  await score.fill('2');
  await expect(page.locator('.smashmas-hat')).toBeVisible();
  await expect(page.locator('.smashmas-snow')).toHaveCount(0);
  expect(
    await page
      .locator('.smashmas-lights')
      .evaluate((el) => getComputedStyle(el, '::before').animationName),
  ).toBe('none');
  await ready(page);
  await page.screenshot({ path: info.outputPath('report.png') });
  await page.getByRole('button', { name: 'Decorations', exact: true }).click();
  await chooseOption(page.getByRole('combobox', { name: 'Seasonal decorations' }), 'off');
  await page.keyboard.press('Escape');
  await expect(page.locator('.smashmas-hat')).toHaveCount(0);
  await expect(score).toHaveValue('2');
  expect(submissions).toEqual([]);
  expect(unexpected).toEqual([]);
});

test('Smashmas leaves the operator desk undecorated', async ({ page }, info) => {
  await mockEvent(page, { role: 'admin' });
  await page.addInitScript(() => localStorage.setItem('nemesis.smashmas', 'on'));
  await page.goto(`/operate/${PLAN_ID}?view=broadcast`);
  await expect(page.getByRole('button', { name: 'Intermission browser sources' })).toBeVisible();
  await expect(page.locator('[data-smashmas]')).toHaveCount(0);
  await ready(page);
  await page.screenshot({ path: info.outputPath('operator.png') });
});

for (const theme of ['dark', 'light'] as const)
  for (const width of [390, 1440]) {
    test(`Smashmas shared controls ${width} ${theme}`, async ({ page }, info) => {
      await mockEvent(page);
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript(() => localStorage.setItem('nemesis.smashmas', 'on'));
      await page.goto('/ui');
      const trigger = page.getByRole('button', { name: 'Advanced settings' });
      await trigger.press('Space');
      await page.evaluate(() => scrollTo(0, 0));
      await ready(page);
      await page.screenshot({ path: info.outputPath('controls.png'), fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await chooseOption(page.getByRole('combobox', { name: 'Featured station' }), 'stage');
      await expect(page.getByRole('combobox', { name: 'Featured station' })).toBeFocused();
      for (const tab of ['Reporting', 'Foundations']) {
        await page.getByRole('tab', { name: tab }).press('Enter');
        if (tab === 'Reporting')
          await page.getByRole('switch', { name: 'Use game-count buttons' }).click();
        await page.evaluate(() => scrollTo(0, 0));
        await ready(page);
        await page.screenshot({ path: info.outputPath(`${tab}.png`), fullPage: true });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      }
    });
  }

test('club navigation keeps account actions and every admin link in reach', async ({
  page,
}, info) => {
  await mockEvent(page, { role: 'admin' });
  await page.addInitScript(() => localStorage.setItem('nemesis.smashmas', 'on'));
  await page.goto('/ui');
  const nav = page.locator('.app-nav');
  const theme = nav.getByRole('button', { name: /Theme:/ });
  const signOut = nav.getByRole('button', { name: 'Sign out' });
  await expect(nav.getByRole('link', { name: 'Admin' })).toBeVisible();
  await ready(page);
  await nav.locator('.user-chip-name').evaluate((label) => {
    label.textContent = 'Long account name which should truncate';
  });
  for (const width of [320, 390, 861, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    const height = await nav.evaluate((node) => node.clientHeight);
    const links = nav.locator('.nav-links');
    expect(await links.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
    for (const action of [theme, signOut]) {
      await expect(action).toBeInViewport({ ratio: 1 });
      expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await theme.press('Enter');
    await expect(theme).toBeFocused();
    expect(await nav.evaluate((node) => node.clientHeight)).toBe(height);
    expect(await nav.evaluate((node) => node.getAnimations({ subtree: true }).length)).toBe(0);
    await nav.screenshot({ path: info.outputPath(`nav-${width}.png`) });
  }
});
