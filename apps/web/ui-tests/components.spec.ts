import { expect, test } from '@playwright/test';
import { darwinBaseline, darwinScreenshot } from './darwinScreenshot';
import { AxeBuilder } from '@axe-core/playwright';
import { mockEvent, ready } from './fixtures';
import { chooseOption, clearInput } from '../test-support/controls';

test('select handles keyboard, disabled and empty choices with native form values', async ({
  page,
}) => {
  await page.goto('/ui');
  const select = page.getByRole('combobox', { name: 'Featured station' });
  await select.focus();
  await select.press('Enter');
  await expect(page.getByRole('option', { name: 'Unavailable station' })).toBeDisabled();
  await page.keyboard.press('Home');
  await expect(page.getByRole('option', { name: 'Automatic', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('option', { name: 'Main stage', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(select).toHaveAttribute('data-value', 'stage');
  await expect(select).toBeFocused();
  await page.getByRole('checkbox', { name: 'Publish event board' }).check();
  await page.getByRole('button', { name: 'Read form values' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Station: stage. Published: Yes.' }),
  ).toBeVisible();
  await chooseOption(select, '');
  await expect(select).toHaveText('Automatic');
  await expect(select.locator('.ui-select-icon svg')).toBeVisible();
  await page.getByRole('button', { name: 'Read form values' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Station: Automatic. Published: Yes.' }),
  ).toBeVisible();
});

test('disclosures preserve drafts and switch works from its label and keyboard', async ({
  page,
}) => {
  await page.goto('/ui');
  const trigger = page.getByRole('button', { name: 'Advanced settings' });
  await trigger.focus();
  await trigger.press('Space');
  const field = page.getByRole('textbox', { name: 'Broadcast caption' });
  await field.fill('Finals');
  await trigger.click();
  await expect(field).toBeHidden();
  await trigger.click();
  await expect(field).toHaveValue('Finals');
  const control = page.getByRole('switch', { name: 'Hide inactive players' });
  await expect(control).toBeChecked();
  await page.getByText('Hide inactive players', { exact: true }).click();
  await expect(control).not.toBeChecked();
  await control.focus();
  await control.press('Space');
  await expect(control).toBeChecked();
});

test('confirmation focuses cancel, contains focus and restores the action on Escape', async ({
  page,
}) => {
  await page.goto('/ui');
  const trigger = page.getByRole('button', { name: 'Revoke example access' });
  await trigger.click();
  const dialog = page.getByRole('alertdialog', { name: 'Confirm action' });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await expect(dialog).toHaveAccessibleDescription(
    'Remove guest access? Existing guest passes will stop working.',
  );
  for (let index = 0; index < 5; index++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  }
  expect(
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
      .violations,
  ).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page.getByRole('status').filter({ hasText: 'Access kept' })).toBeVisible();
  await trigger.click();
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Access removed' })).toBeVisible();
});

test.beforeEach(async ({ page }) => {
  await mockEvent(page);
});

test('dialog contains focus, validates, closes with Escape and restores the trigger', async ({
  page,
}) => {
  await page.goto('/ui');
  const trigger = page.getByRole('button', { name: 'Edit player', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Edit player' });
  await expect(dialog).toBeVisible();
  const field = dialog.getByRole('textbox', { name: 'Registry name' });
  await field.fill('');
  await dialog.getByRole('button', { name: 'Save player' }).click();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription('Enter a player name.');
  for (let index = 0; index < 8; index++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await field.fill('Jordan');
  await dialog.getByRole('button', { name: 'Save player' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('status').filter({ hasText: 'Jordan saved.' })).toBeVisible();
});

test('tabs support arrow keys and manual activation, help works by keyboard', async ({ page }) => {
  await page.goto('/ui');
  const controls = page.getByRole('tab', { name: 'Controls' });
  await controls.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Reporting' })).toBeFocused();
  await expect(controls).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  const report = page.getByRole('tabpanel', { name: 'Reporting' });
  await expect(report).toBeVisible();
  const jordan = report.getByLabel('Jordan', { exact: true });
  const confirm = report.getByRole('button', { name: 'Confirm result' });
  await clearInput(jordan);
  await expect(confirm).toBeDisabled();
  await jordan.press('2');
  await confirm.click();
  await expect(report.getByRole('status')).toHaveText('Result confirmed: 0–2.');
  await controls.click();
  const help = page.getByRole('button', { name: 'Explain: Ranked rating' });
  await help.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Ranked rating' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(help).toBeFocused();
});

test('registry modal restores focus for an existing conditional caller', async ({ page }) => {
  await mockEvent(page, { role: 'admin' });
  await page.goto('/admin/players');
  const trigger = page.getByRole('button', { name: 'New player', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'New player' });
  await expect(dialog.getByRole('textbox', { name: 'Registry name' })).toBeFocused();
  await expect(dialog.getByRole('button', { name: 'Create player' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

for (const theme of ['dark', 'light'] as const) {
  test(
    `gallery ${theme}: labelled controls, visible states and contrast`,
    darwinBaseline,
    async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto('/ui');
      await ready(page);
      const result = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze();
      expect(result.violations).toEqual([]);
      await expect(page.getByRole('button', { name: 'Saving…' })).toBeDisabled();
      await darwinScreenshot(page, `gallery-${theme}.png`, { fullPage: true });
    },
  );
}

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`shared controls respond to keyboard input with motion set to ${reducedMotion}`, async ({
    page,
  }) => {
    await mockEvent(page);
    await page.emulateMedia({ reducedMotion });
    await page.goto('/ui');
    const toggle = page.getByRole('switch', { name: 'Hide inactive players' });
    const advanced = page.getByRole('button', { name: 'Advanced settings' });
    await expect(toggle).toBeChecked();
    await ready(page);
    const motion = await page.evaluateHandle(() => {
      const events = new Set<string>();
      document.addEventListener('transitionrun', (event) => {
        if (event.propertyName === 'transform' && event.target instanceof Element)
          events.add(event.target.getAttribute('class') ?? '');
      });
      document.addEventListener('animationstart', (event) => events.add(event.animationName));
      return events;
    });
    await toggle.press('Space');
    await expect(toggle).not.toBeChecked();
    await advanced.press('Enter');
    await expect(advanced).toBeFocused();
    await expect(advanced).toHaveAttribute('aria-expanded', 'true');
    await ready(page);
    const edit = page.getByRole('button', { name: 'Edit player' });
    await edit.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    await ready(page);
    await page.keyboard.press('Escape');
    await expect(edit).toBeFocused();
    const observed = await motion.evaluate((events) => [...events]);
    if (reducedMotion === 'reduce') expect(observed).toEqual([]);
    else
      expect(observed).toEqual(
        expect.arrayContaining(['ui-switch-thumb', 'ui-disclosure-icon', 'ui-enter']),
      );
  });
}

test('search supports keyboard selection and score counters respect draft edits and bounds', async ({
  page,
}) => {
  await page.goto('/ui');
  const picker = page.getByRole('combobox', { name: 'Find your matches' });
  await picker.fill('a');
  await picker.press('ArrowDown');
  await picker.press('Enter');
  await expect(picker).toHaveValue('Ash');
  await page.getByRole('tab', { name: 'Reporting' }).click();
  const score = page.getByRole('spinbutton', { name: 'Jordan' });
  const minus = page.getByRole('button', { name: 'Subtract a game from Jordan' });
  const plus = page.getByRole('button', { name: 'Add a game to Jordan' });
  await expect(minus).toBeDisabled();
  await plus.press('Space');
  await expect(score).toHaveValue('1');
  await score.fill('5');
  await expect(plus).toBeDisabled();
  await minus.click();
  await expect(score).toHaveValue('4');
});

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`one moving underline follows committed tabs and route links · ${reducedMotion}`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion });
    await page.goto('/ui');
    const list = page.getByRole('tablist', { name: 'Component examples' });
    await expect(list).toHaveAttribute('data-selection-line', 'still');
    await ready(page);
    const read = () =>
      list.evaluate((strip) => {
        const matrix = new DOMMatrixReadOnly(getComputedStyle(strip, '::before').transform);
        return [matrix.e, matrix.a];
      });
    const original = await read();
    await page.getByRole('tab', { name: 'Controls' }).press('ArrowRight');
    expect(await read()).toEqual(original);
    await page.keyboard.press('Enter');
    await expect(list).toHaveAttribute('data-selection-line', 'move');
    const selection = page.getByRole('tab', { name: 'Reporting' });
    const target = await selection.evaluate((el: HTMLElement) => [el.offsetLeft, el.offsetWidth]);
    expect(target).not.toEqual(original);
    await expect.poll(read).toEqual(target);
    const timing = await list.evaluate(
      (strip) => getComputedStyle(strip, '::before').transitionDuration,
    );
    expect(timing).toBe(reducedMotion === 'reduce' ? '0s' : '0.25s');
    await page.locator('.nav-links a[href="/tournaments"]').click();
    await page.locator('.nav-links a[href="/play"]').click();
    const nav = page.locator('.nav-links');
    await expect(nav).toHaveAttribute('data-selection-line', 'move');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect
      .poll(() =>
        nav.evaluate((strip) => {
          const target = strip.querySelector<HTMLElement>('[aria-current="page"]')!;
          const m = new DOMMatrixReadOnly(getComputedStyle(strip, '::before').transform);
          return Math.abs(m.e - target.offsetLeft) + Math.abs(m.a - target.offsetWidth);
        }),
      )
      .toBeLessThan(1);
  });
}
