import { expect, type Locator, type Page } from '@playwright/test';

/** Clear with the keyboard so controlled fields must preserve the empty edit. */
export async function clearInput(control: Locator) {
  await control.press('ControlOrMeta+A');
  await control.press('Backspace');
  await expect(control).toHaveValue('');
}

/** Exercise the visible select or autocomplete, including clear actions. */
export async function chooseOption(control: Locator, choice: string | { label: string }) {
  if (choice === '' && (await control.getAttribute('aria-autocomplete')) === 'list') {
    await control.locator('..').getByRole('button', { name: 'Clear player' }).click();
    await expect(control).toHaveValue('');
    return;
  }
  await control.click();
  const menu = control.page().getByRole('listbox');
  const option =
    typeof choice === 'string'
      ? menu.locator(`[role="option"][data-value=${JSON.stringify(choice)}]`)
      : menu.getByRole('option', { name: choice.label, exact: true });
  await option.click();
  await expect(menu).toBeHidden();
}

export async function optionValues(control: Locator) {
  await control.click();
  const menu = control.page().getByRole('listbox');
  const values = await menu
    .locator('[role="option"]:not([data-disabled])')
    .evaluateAll((options) =>
      options.map((option) => option.getAttribute('data-value') ?? '').filter(Boolean),
    );
  await control.press('Escape');
  return values;
}

/** Captions describe the round or pool and can be shared by multiple matches. */
export function matchCard(page: Page, matchId: string) {
  const id = JSON.stringify(matchId);
  return page.locator(
    `article.ops-match:visible:is([data-operator-match-id=${id}], [data-player-match-id=${id}])`,
  );
}

export async function chooseScore(card: Locator, side: 0 | 1, score: '2–0' | '2–1') {
  await card.getByRole('group', { name: 'Who won?' }).getByRole('button').nth(side).click();
  await card.getByRole('button', { name: score, exact: true }).click();
}
