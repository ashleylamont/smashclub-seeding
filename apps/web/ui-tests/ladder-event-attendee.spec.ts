import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Locator } from '@playwright/test';
import type { PublicEventSnapshot } from '../src/lib/usePlayerEventHub';
import { chooseOption } from '../test-support/controls';
import { mockEvent, PLAN_ID, ready } from './fixtures';

type Fixture = Awaited<ReturnType<typeof mockEvent>>;

async function expectAttendeeScoreFields(container: Locator, player1: string, player2: string) {
  for (const player of [player1, player2]) {
    const buttons = container.getByRole('group', { name: player, exact: true });
    await expect(buttons.getByRole('button')).toHaveText(['0', '1', '2', '3']);
  }
  await expect(container.getByText(/For scores above 3, ask a TO/)).toBeVisible();
  await expect(container).not.toContainText('A TO checks this score before');
  await expect(container.getByRole('button', { name: 'Add characters (optional)' })).toBeVisible();
}

function ladderEvent(fixture: Fixture) {
  const { snapshot } = fixture;
  const match = snapshot.matches.find(({ status }) => status === 'playing')!;
  const ownPrevious = snapshot.matches.find(
    (item) => item.status === 'ready' && [item.player1Id, item.player2Id].includes(match.player1Id),
  )!;
  Object.assign(ownPrevious, {
    status: 'complete',
    outcome: 'played',
    winnerId: match.player1Id,
    score1: ownPrevious.player1Id === match.player1Id ? 2 : 1,
    score2: ownPrevious.player2Id === match.player1Id ? 2 : 1,
  });
  const stationQueues: NonNullable<PublicEventSnapshot['stationQueues']> = snapshot.stationQueues;
  for (const queue of stationQueues) {
    if (queue.nextMatchId === ownPrevious.id) queue.nextMatchId = null;
    queue.upcoming = queue.upcoming.filter(({ matchId }) => matchId !== ownPrevious.id);
  }
  const names = snapshot.entrants.map(({ id }) => id);
  const field: NonNullable<PublicEventSnapshot['qualification']>[number] = {
    division: match.division === 'lower' ? 'lower' : 'upper',
    poolIndex: match.poolIndex!,
    kind: 'ladder',
    round: 2,
    rounds: 4,
    complete: false,
    played: 4,
    scheduled: 20,
    standingsThroughRound: 1,
    ladderHistory: [
      { round: 0, order: names },
      { round: 1, order: [...names].reverse() },
    ],
    standings: names.map((id, index) => ({
      id,
      place: index + 1,
      wins: 0,
      losses: 0,
      byes: 0,
      opposition: 0,
      gameDifference: 0,
    })),
  };
  fixture.responses['eventOps.snapshot'] = {
    ...snapshot,
    plan: {
      ...snapshot.plan,
      structure: 'pipeline',
      structureOptions: {
        roundRobinMeetings: 1,
        pipeline: {
          divisions: 1,
          qualification: { kind: 'ladder', rounds: 4, roundScheduling: 'rolling' },
          finals: [
            { name: 'Championship', kind: 'single_elimination', entrants: 8 },
            { name: 'Placement', kind: 'single_elimination', entrants: 8 },
          ],
          repeatLast: true,
        },
      },
    },
    qualification: [field],
    announcements: [
      { id: 'notice-1', message: 'Please bring your own controller.', expiresAt: null },
    ],
  };
  return { match, ownPrevious, field };
}

for (const theme of ['dark', 'light'] as const)
  for (const width of [390, 1440])
    test(`ladder Event Night at ${width}px in ${theme} shares reports and keeps manual tab choice`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
      const fixture = await mockEvent(page, { role: 'player' });
      const { match, field } = ladderEvent(fixture);
      await page.goto(`/play/${PLAN_ID}`);
      const tabs = page.getByRole('tablist', { name: 'Event Night sections' });
      await expect(tabs.getByRole('tab')).toHaveText([
        'Stage 1 – Ladder',
        'Stage 2 – Bracket',
        'Matches',
        'Crowd Picks',
        'Standings',
      ]);
      await expect(tabs.getByRole('tab', { name: 'Stage 1 – Ladder' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(page.getByText('Please bring your own controller.')).toHaveCount(0);
      const personal = page.getByRole('region', { name: 'Your next match' });
      await chooseOption(
        personal.getByRole('combobox', { name: 'Find your matches' }),
        match.player1Id!,
      );
      await expect(personal).toContainText(match.player2Name!);
      await expect(personal).toContainText('Previous matches');
      await expect(personal).toContainText('W 2–1');
      await expect(
        personal.getByRole('progressbar', { name: 'Your Stage 1 matches completed' }),
      ).toBeVisible();
      await expect(personal).not.toContainText(/\d+ v \d+|verify your reporting identity/);
      await ready(page);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: info.outputPath('ladder-attendee.png') });
      if (width === 390) {
        const inline = personal.getByRole('button', { name: 'Report score' });
        await expect(inline).toBeInViewport({ ratio: 1 });
        await expect(personal.locator('.ladder-personal-current h3')).toBeInViewport();
        await expect(inline).toHaveAttribute('aria-expanded', 'false');
        await inline.click();
        await expectAttendeeScoreFields(personal, match.player1Name!, match.player2Name!);
        await personal.getByRole('button', { name: `${match.player1Name}: 2 games` }).click();
        await personal.evaluate((element) => element.scrollIntoView({ block: 'start' }));
        await personal.locator('.ladder-personal-current').screenshot({
          path: info.outputPath('inline-score.png'),
        });
        expect(
          (
            await new AxeBuilder({ page })
              .include('.ladder-personal-current')
              .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
              .analyze()
          ).violations,
        ).toEqual([]);
        await inline.click();
      }
      await personal.evaluate((element) => element.scrollIntoView({ block: 'start' }));
      await personal.screenshot({ path: info.outputPath('personal-match.png') });
      const headerAction = page.getByRole('button', { name: 'Submit match', exact: true });
      await headerAction.click();
      const dialog = page.getByRole('dialog', { name: 'Submit match' });
      const search = dialog.getByLabel('Find your name');
      await expect(search).toBeFocused();
      await ready(page);
      await dialog.screenshot({ path: info.outputPath('report-name-picker.png') });
      await search.fill(match.player1Name!);
      await search.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expectAttendeeScoreFields(dialog, match.player1Name!, match.player2Name!);
      await expect(dialog).not.toContainText(/\d+ v \d+|proof of identity/);
      const two = dialog.getByRole('button', { name: `${match.player1Name}: 2 games` });
      if (width === 390) await expect(two).toHaveAttribute('aria-pressed', 'true');
      else await two.click();
      await dialog.getByRole('button', { name: `${match.player2Name}: 1 game` }).click();
      await expect(dialog.getByText('Games won by each player.', { exact: false })).toBeVisible();
      const gap = await dialog.locator('.ladder-report-body').evaluate((element) => {
        const [selection, card, history] = Array.from(element.children).map((child) =>
          child.getBoundingClientRect(),
        );
        return Math.min(card.top - selection.bottom, history.top - card.bottom);
      });
      expect(gap).toBeGreaterThanOrEqual(12);
      await dialog.screenshot({ path: info.outputPath('report-score.png') });
      expect(
        (
          await new AxeBuilder({ page })
            .include('.ladder-submit-dialog')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
      await dialog.getByRole('button', { name: 'Submit for approval' }).click();
      await expect(dialog).toContainText('Score submitted for TO approval');
      expect(fixture.submissions).toHaveLength(1);
      expect(fixture.submissions[0]).toMatchObject({
        matchId: match.id,
        score1: 2,
        score2: 1,
        expectedRevision: match.revision,
      });
      await dialog.getByRole('button', { name: 'Close dialog' }).click();
      await expect(headerAction).toBeFocused();
      await expect(personal).toContainText('Awaiting organiser review');
      await tabs.getByRole('tab', { name: 'Matches', exact: true }).click();
      await expect(page.getByRole('tab', { name: 'Playing now' })).toBeVisible();
      const playing = page
        .getByRole('region', { name: 'Event matches' })
        .locator(`[data-player-match-id="${match.id}"]`);
      const reportButton = playing.getByRole('button', { name: 'Report score' });
      await reportButton.click();
      await expect(
        dialog.getByRole('group', { name: 'Matching entrants' }).getByRole('button'),
      ).toHaveCount(2);
      await dialog.getByRole('button', { name: 'Close dialog' }).click();
      await expect(reportButton).toBeFocused();
      await page.getByRole('tab', { name: 'Upcoming' }).click();
      field.complete = true;
      await expect(page.getByRole('region', { name: 'Event stage and progress' })).toContainText(
        'Stage 2 – Bracket',
      );
      await expect(tabs.getByRole('tab', { name: 'Matches', exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await ready(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      expect(
        (
          await new AxeBuilder({ page })
            .include('.player-event-hub')
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
      await page.getByRole('region', { name: 'Event matches' }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('match-filters.png') });
      expect(fixture.unexpected).toEqual([]);
    });

test('ladder reporting QR opens the name-first dialog with guest access and no token in the address', async ({
  page,
}) => {
  const fixture = await mockEvent(page);
  const { match } = ladderEvent(fixture);
  const token = 'fixture-ladder-invitation';
  const sessionToken = 'fixture-ladder-session-secret'.repeat(2);
  fixture.responses['eventOps.guests.redeem'] = { sessionToken, expiresAt: null };
  fixture.responses['eventOps.guests.matches'] = { ...fixture.snapshot, reports: [] };
  const urls: string[] = [];
  page.on('request', (request) => urls.push(request.url()));
  await page.goto(`/play/${PLAN_ID}?station=${match.stationId}#token=${token}`);
  const dialog = page.getByRole('dialog', { name: 'Submit match' });
  await expect(dialog.getByLabel('Find your name')).toBeFocused();
  await expect(page).not.toHaveURL(new RegExp(token));
  await dialog.getByLabel('Find your name').fill(match.player1Name!);
  await dialog.getByLabel('Find your name').press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('button', { name: `${match.player1Name}: 2 games` })).toBeVisible();
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.getByRole('button', { name: 'Submit match', exact: true })).toBeVisible();
  expect(urls.some((url) => url.includes(token) || url.includes(sessionToken))).toBe(false);
  expect(fixture.unexpected).toEqual([]);
});

test('calling a match keeps the ticket focused on the opponent and status', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const fixture = await mockEvent(page, { role: 'player' });
  const { match } = ladderEvent(fixture);
  match.started = false;
  await page.goto(`/play/${PLAN_ID}`);
  const personal = page.getByRole('region', { name: 'Your next match' });
  await chooseOption(
    personal.getByRole('combobox', { name: 'Find your matches' }),
    match.player1Id!,
  );
  await expect(personal.getByText('Playing now', { exact: true })).toBeVisible();
  await expect(personal.locator('.ticket-call')).not.toContainText(/Station|Stage|Ladder round/);
  await expect(personal).not.toContainText('Called');
  await ready(page);
  await personal.evaluate((element) => element.scrollIntoView({ block: 'start' }));
  await personal.screenshot({ path: info.outputPath('called-match.png') });
  expect(fixture.unexpected).toEqual([]);
});

test('ladder tabs default to finals when published and remain read-only after finalization', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { role: 'player' });
  const { match, field } = ladderEvent(fixture);
  await page.goto(`/play/${PLAN_ID}`);
  const tabs = page.getByRole('tablist', { name: 'Event Night sections' });
  await expect(tabs.getByRole('tab', { name: 'Stage 1 – Ladder' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  field.complete = true;
  await expect(tabs.getByRole('tab', { name: 'Stage 2 – Bracket' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await tabs.getByRole('tab', { name: 'Matches', exact: true }).click();
  const personal = page.getByRole('region', { name: 'Your next match' });
  await chooseOption(
    personal.getByRole('combobox', { name: 'Find your matches' }),
    match.player1Id!,
  );
  const event = fixture.responses['eventOps.snapshot'] as PublicEventSnapshot;
  event.plan.status = 'complete';
  await expect(page.getByRole('button', { name: 'Reporting closed' })).toBeDisabled();
  await expect(tabs.getByRole('tab', { name: 'Matches', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(personal).toContainText('W 2–1');
  await expect(personal.getByRole('button', { name: 'Report score' })).toHaveCount(0);
  expect(fixture.unexpected).toEqual([]);
});

test('gallery game-count buttons share score state and support keyboard activation', async ({
  page,
}, info) => {
  await page.goto('/ui');
  const reporting = page.getByRole('tab', { name: 'Reporting' });
  await reporting.click();
  const card = page
    .getByRole('article')
    .filter({ has: page.getByRole('heading', { name: 'Report a score' }) });
  const toggle = card.getByRole('switch', { name: 'Use game-count buttons' });
  await toggle.press('Space');
  await expect(card.getByRole('group', { name: 'Jordan' }).getByRole('button')).toHaveText([
    '0',
    '1',
    '2',
    '3',
  ]);
  await ready(page);
  await card.screenshot({ path: info.outputPath('gallery-game-counts.png') });
  const first = card.getByRole('button', { name: 'Alex with a long tournament alias: 2 games' });
  await first.press('Enter');
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await card.getByRole('button', { name: 'Confirm result' }).click();
  await expect(card).toContainText('Result confirmed: 2–0.');
  await toggle.press('Space');
  await expect(
    card.getByRole('spinbutton', { name: 'Alex with a long tournament alias' }),
  ).toHaveValue('2');
  await card.getByRole('spinbutton', { name: 'Alex with a long tournament alias' }).fill('5');
  await expect(card.getByRole('button', { name: 'Confirm result' })).toBeEnabled();
  await toggle.press('Space');
  await expect(card).toContainText('Your draft includes a score outside 0–3');
  await expect(card.getByRole('button', { name: 'Confirm result' })).toBeDisabled();
});

test('a restored exceptional attendee draft is not silently submitted or overwritten', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { role: 'player' });
  const { match } = ladderEvent(fixture);
  const open = async () => {
    await page.getByRole('button', { name: 'Submit match', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Submit match' });
    await dialog.getByLabel('Find your name').fill(match.player1Name!);
    await dialog.getByLabel('Find your name').press('Enter');
    return dialog;
  };
  await page.goto(`/play/${PLAN_ID}`);
  let dialog = await open();
  await dialog.getByRole('button', { name: `${match.player1Name}: 2 games` }).click();
  await dialog.getByRole('button', { name: `${match.player2Name}: 1 game` }).click();
  const key = 'nemesis:score-drafts:v1';
  await expect
    .poll(() => page.evaluate((key) => sessionStorage.getItem(key), key))
    .toContain('"score2":1');
  // Simulate a same-tab score draft saved by the previous 0–5 controls before the release.
  await page.evaluate((key) => {
    const saved = JSON.parse(sessionStorage.getItem(key)!);
    saved[0].entries[0][1].score1 = 4;
    sessionStorage.setItem(key, JSON.stringify(saved));
  }, key);
  await page.reload();
  dialog = await open();
  await expect(dialog).toContainText('Your draft includes a score outside 0–3');
  await expect(dialog.getByRole('button', { name: 'Submit for approval' })).toBeDisabled();
  await expect(
    dialog.getByRole('button', { name: `${match.player2Name}: 1 game` }),
  ).toHaveAttribute('aria-pressed', 'true');
  expect(fixture.submissions).toEqual([]);
  await dialog.getByRole('button', { name: `${match.player1Name}: 3 games` }).click();
  await dialog.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(dialog).toContainText('Score submitted for TO approval');
  expect(fixture.submissions).toHaveLength(1);
  expect(fixture.submissions[0]).toMatchObject({ score1: 3, score2: 1 });
  expect(fixture.unexpected).toEqual([]);
});

test('a recorded exceptional score stays authoritative while an attendee can report a different in-range result', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { role: 'player' });
  const { match, ownPrevious } = ladderEvent(fixture);
  fixture.snapshot.settings.scoreReportingMode = 'approve_unless_disputed';
  Object.assign(ownPrevious, {
    score1: ownPrevious.player1Id === match.player1Id ? 4 : 1,
    score2: ownPrevious.player2Id === match.player1Id ? 4 : 1,
  });
  await page.goto(`/play/${PLAN_ID}`);
  await page.getByRole('button', { name: 'Submit match', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Submit match' });
  await dialog.getByLabel('Find your name').fill(match.player1Name!);
  await dialog.getByLabel('Find your name').press('Enter');
  await dialog.getByRole('button', { name: 'Review result' }).first().click();
  await expect(dialog).toContainText(
    `Confirmed result: ${ownPrevious.score1} – ${ownPrevious.score2}`,
  );
  await expect(dialog.getByRole('button', { name: 'Confirm recorded score' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Report a different score' }).click();
  await expect(dialog).toContainText('Your draft includes a score outside 0–3');
  await expect(dialog.getByRole('button', { name: 'Send different score to TOs' })).toBeDisabled();
  await dialog.getByRole('button', { name: `${match.player1Name}: 3 games` }).click();
  await expect(dialog.getByRole('button', { name: 'Send different score to TOs' })).toBeEnabled();
  expect(fixture.submissions).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});

test('retry across reporting entry points preserves the original request ID and score draft', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { role: 'player' });
  const { match } = ladderEvent(fixture);
  const submissions: Record<string, unknown>[] = [];
  let fail = true;
  await page.route('**/api/trpc/eventOps.reportScore*', async (route) => {
    const body = JSON.parse(route.request().postData()!);
    const batch = new URL(route.request().url()).searchParams.has('batch');
    submissions.push(batch ? body[0] : body);
    if (!fail) return route.fallback();
    fail = false;
    const error = {
      error: {
        message: 'Temporary reporting failure. Try again.',
        code: -32603,
        data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 },
      },
    };
    await route.fulfill({ status: 500, json: batch ? [error] : error });
  });

  await page.goto(`/play/${PLAN_ID}`);
  await page.getByRole('button', { name: 'Submit match', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Submit match' });
  await dialog.getByLabel('Find your name').fill(match.player1Name!);
  await dialog.getByLabel('Find your name').press('Enter');
  await dialog.getByRole('button', { name: `${match.player1Name}: 2 games` }).click();
  await dialog.getByRole('button', { name: `${match.player2Name}: 1 game` }).click();
  await dialog.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Temporary reporting failure');
  await dialog.getByRole('button', { name: 'Close dialog' }).click();

  await page
    .getByRole('tablist', { name: 'Event Night sections' })
    .getByRole('tab', { name: 'Matches', exact: true })
    .click();
  await page
    .getByRole('region', { name: 'Event matches' })
    .locator(`[data-player-match-id="${match.id}"]`)
    .getByRole('button', { name: 'Report score' })
    .click();
  await dialog
    .getByRole('group', { name: 'Matching entrants' })
    .getByRole('button', { name: match.player1Name! })
    .click();
  await expect(
    dialog.getByRole('button', { name: `${match.player1Name}: 2 games` }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    dialog.getByRole('button', { name: `${match.player2Name}: 1 game` }),
  ).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(dialog).toContainText('Score submitted for TO approval');
  expect(submissions).toHaveLength(2);
  expect(submissions[0]).toEqual(submissions[1]);
  expect(fixture.unexpected).toEqual([]);
});

test('an immediate match result returns dialog focus to the stable header when its card is removed', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { role: 'player' });
  const { match } = ladderEvent(fixture);
  fixture.snapshot.settings.scoreReportingMode = 'approve_unless_disputed';
  fixture.mutationResponses.set('eventOps.reportScore', () => {
    Object.assign(match, {
      status: 'complete',
      outcome: 'played',
      winnerId: match.player1Id,
      score1: 2,
      score2: 1,
      revision: match.revision + 1,
    });
    return { id: 'fixture-approved-report', status: 'approved', isDispute: false };
  });
  await page.goto(`/play/${PLAN_ID}`);
  await page
    .getByRole('tablist', { name: 'Event Night sections' })
    .getByRole('tab', { name: 'Matches', exact: true })
    .click();
  const card = page
    .getByRole('region', { name: 'Event matches' })
    .locator(`[data-player-match-id="${match.id}"]`);
  await card.getByRole('button', { name: 'Report score' }).click();
  const dialog = page.getByRole('dialog', { name: 'Submit match' });
  await dialog
    .getByRole('group', { name: 'Matching entrants' })
    .getByRole('button', { name: match.player1Name! })
    .click();
  await dialog.getByRole('button', { name: `${match.player1Name}: 2 games` }).click();
  await dialog.getByRole('button', { name: `${match.player2Name}: 1 game` }).click();
  await dialog.getByRole('button', { name: 'Submit result' }).click();
  await expect(dialog).toContainText('Confirmed result: 2 – 1');
  await expect(card).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Close dialog' }).click();
  await expect(page.getByRole('button', { name: 'Submit match', exact: true })).toBeFocused();
  expect(fixture.unexpected).toEqual([]);
});

test('a pairing removed while the report dialog is open never silently switches the report to another match', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { role: 'player' });
  const { match } = ladderEvent(fixture);
  await page.goto(`/play/${PLAN_ID}`);
  await page.getByRole('button', { name: 'Submit match', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Submit match' });
  await dialog.getByLabel('Find your name').fill(match.player1Name!);
  await dialog.getByLabel('Find your name').press('Enter');
  await dialog.getByRole('button', { name: `${match.player1Name}: 2 games` }).click();
  fixture.snapshot.matches.splice(fixture.snapshot.matches.indexOf(match), 1);
  await expect(dialog).toContainText('The pairing changed. Choose your name again.');
  await expect(dialog.getByRole('button', { name: 'Submit for approval' })).toHaveCount(0);
  expect(fixture.submissions).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});

test('ladder Results name the recorded winner and distinguish a forfeit from a played score', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { role: 'player' });
  const { ownPrevious } = ladderEvent(fixture);
  const forfeited = fixture.snapshot.matches.find(
    (match) => match.id !== ownPrevious.id && match.status === 'complete' && match.player2Id,
  )!;
  Object.assign(forfeited, {
    outcome: 'forfeit',
    winnerId: forfeited.player2Id,
    score1: null,
    score2: null,
  });
  const winner =
    ownPrevious.winnerId === ownPrevious.player1Id
      ? ownPrevious.player1Name
      : ownPrevious.player2Name;
  await page.goto(`/play/${PLAN_ID}`);
  await page
    .getByRole('tablist', { name: 'Event Night sections' })
    .getByRole('tab', { name: 'Matches', exact: true })
    .click();
  await page
    .getByRole('tablist', { name: 'Match views' })
    .getByRole('tab', { name: 'Results', exact: true })
    .click();
  const region = page.getByRole('region', { name: 'Event matches' });
  const playedCard = region.locator(`[data-player-match-id="${ownPrevious.id}"]`);
  const forfeitCard = region.locator(`[data-player-match-id="${forfeited.id}"]`);
  await expect(playedCard).toContainText(`Winner: ${winner}`);
  await expect(playedCard).toContainText(
    `Confirmed result: ${ownPrevious.score1} – ${ownPrevious.score2}`,
  );
  await expect(forfeitCard).toContainText(
    `${forfeited.player2Name} advances · ${forfeited.player1Name} forfeits.`,
  );
  await expect(forfeitCard).not.toContainText('Confirmed result:');
  expect(fixture.unexpected).toEqual([]);
});

for (const mode of ['to_review', 'approve_unless_disputed'] as const)
  test(`mobile inline form displays the actual ${mode} submission receipt`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    const fixture = await mockEvent(page, { role: 'player' });
    const { match } = ladderEvent(fixture);
    fixture.snapshot.settings.scoreReportingMode = mode;
    const submissions: Record<string, unknown>[] = [];
    fixture.mutationResponses.set('eventOps.reportScore', (input) => {
      submissions.push(input as Record<string, unknown>);
      if (mode === 'approve_unless_disputed') {
        Object.assign(match, {
          status: 'complete',
          outcome: 'played',
          winnerId: match.player1Id,
          score1: 2,
          score2: 1,
          revision: match.revision + 1,
        });
        return { id: 'fixture-inline-approved', status: 'approved', isDispute: false };
      }
      return { id: 'fixture-inline-pending', status: 'pending', isDispute: false };
    });
    await page.goto(`/play/${PLAN_ID}`);
    const personal = page.getByRole('region', { name: 'Your next match' });
    await chooseOption(
      personal.getByRole('combobox', { name: 'Find your matches' }),
      match.player1Id!,
    );
    await personal.getByRole('button', { name: 'Report score' }).click();
    await personal.getByRole('button', { name: `${match.player1Name}: 2 games` }).click();
    await personal.getByRole('button', { name: `${match.player2Name}: 1 game` }).click();
    await personal
      .getByRole('button', {
        name: mode === 'to_review' ? 'Submit for approval' : 'Submit result',
      })
      .click();
    if (mode === 'approve_unless_disputed') {
      await expect(personal).toContainText(
        `Result confirmed: ${match.player1Name} 2–1 ${match.player2Name}`,
      );
      await expect(personal.getByRole('heading', { name: `vs ${match.player2Name}` })).toHaveCount(
        0,
      );
      await expect(personal).toContainText('Previous matches');
    } else {
      await expect(personal).toContainText('Score submitted for TO approval');
      await expect(personal.locator('.confirmed-score')).toHaveCount(0);
      await expect(personal).toContainText('Awaiting organiser review');
    }
    expect(submissions).toHaveLength(1);
    expect(submissions[0]).toMatchObject({ matchId: match.id, score1: 2, score2: 1 });
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(fixture.unexpected).toEqual([]);
  });

for (const [width, reducedMotion] of [
  [390, 'reduce'],
  [1440, 'no-preference'],
] as const)
  test(`first report stamps the published result at ${width}px with motion ${reducedMotion}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ reducedMotion });
    const fixture = await mockEvent(page, { role: 'player' });
    const { match } = ladderEvent(fixture);
    Object.assign(fixture.snapshot.settings, { scoreReportingMode: 'first_report' });
    fixture.mutationResponses.set('eventOps.reportScore', () => {
      Object.assign(match, {
        status: 'complete',
        outcome: 'played',
        winnerId: match.player1Id,
        score1: 2,
        score2: 1,
        revision: match.revision + 1,
      });
      return { id: 'fixture-approved', status: 'approved', isDispute: false };
    });
    await page.goto(`/play/${PLAN_ID}?player=${match.player1Id}`);
    const ticket = page.getByRole('region', { name: 'Your next match' });
    await ticket.getByRole('button', { name: 'Report score' }).click();
    const form = width === 390 ? ticket : page.getByRole('dialog', { name: 'Submit match' });
    await form.getByRole('group', { name: 'Who won?' }).getByRole('button').first().press('Enter');
    await form.getByRole('button', { name: '2–1', exact: true }).click();
    const receipt = form.locator('.confirmed-score');
    await expect(receipt).toHaveCount(0);
    await form.getByRole('button', { name: 'Submit result' }).click();
    await expect(receipt).toContainText(/Confirmed result|Result confirmed/);
    await expect(receipt.locator('svg')).toHaveCSS(
      'animation-name',
      reducedMotion === 'reduce' ? 'none' : 'receipt-stamp',
    );
    await ready(page);
    await page.screenshot({ path: info.outputPath('first-result.png') });
    expect(fixture.unexpected).toEqual([]);
  });

test('phone player search is reversible and pinning a ladder row keeps round navigation in place', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await mockEvent(page, { role: 'player' });
  const { match } = ladderEvent(fixture);
  const snapshot = fixture.responses['eventOps.snapshot'] as PublicEventSnapshot;
  snapshot.announcements = [];
  await page.goto(`/play/${PLAN_ID}`);
  const picker = page.getByRole('combobox', { name: 'Find your matches' });
  await picker.fill(match.player1Name!);
  await expect(page.getByRole('option', { name: 'Everyone' })).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(page.locator('.ticket-call')).toContainText(match.player2Name!);
  await expect(page.getByText('Reporting access', { exact: true })).toHaveCount(0);
  await expect(page.getByText('No announcements right now.')).toHaveCount(0);
  await picker.fill('Missing player');
  await expect(page.getByText('No matches. Try a different name.')).toBeVisible();
  await picker.press('Escape');
  await expect(picker).toHaveValue(new RegExp(match.player1Name!));
  await page.getByRole('button', { name: 'Clear player' }).click();
  await expect(picker).toHaveValue('');
  const row = page.locator('.ladder-round-row:visible').first();
  await row.scrollIntoViewIfNeeded();
  await ready(page);
  const nav = page.locator('.ladder-round-mobile-nav');
  const position = () => nav.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
  const top = await position();
  await row.click();
  await expect(page.getByRole('button', { name: 'Clear selection' })).toBeVisible();
  expect(await position()).toBe(top);
  await page.screenshot({ path: info.outputPath('pinned.png') });
  await page.getByRole('button', { name: 'Clear selection' }).click();
  expect(await position()).toBe(top);
});

test('ladder waiting for its first published field never presents empty pools', async ({
  page,
}) => {
  const fixture = await mockEvent(page, { role: 'player' });
  ladderEvent(fixture);
  const snapshot = fixture.responses['eventOps.snapshot'] as PublicEventSnapshot;
  snapshot.qualification = [];
  snapshot.matches = [];
  await page.goto(`/play/${PLAN_ID}`);
  await expect(page.getByText('No ladder rounds have been published yet.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Pools', exact: true })).toHaveCount(0);
});

for (const theme of ['light', 'dark'] as const)
  test(`TO draw shows the real ladder order on ${theme} paper`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    const fixture = await mockEvent(page, { role: 'admin' });
    const { field } = ladderEvent(fixture);
    const { plan } = fixture.responses['eventOps.snapshot'] as PublicEventSnapshot;
    Object.assign(fixture.overview.plan, {
      structure: plan.structure,
      structureOptions: plan.structureOptions,
    });
    Object.assign(fixture.overview, { qualification: [field] });
    await page.goto(`/operate/${PLAN_ID}?view=draw`);
    const standings = page.getByRole('region', { name: 'Qualification standings', exact: true });
    await expect(standings.getByRole('heading', { name: 'Live ladder' })).toBeVisible();
    await expect(standings).toContainText('Standings through round 1');
    await expect(page.getByRole('heading', { name: 'Pool standings' })).toHaveCount(0);
    await ready(page);
    await standings.getByRole('button', { name: 'Explain: Standings key' }).click();
    await expect(page.getByRole('dialog', { name: 'Standings key' })).toContainText(
      'games won minus games lost',
    );
    await page.keyboard.press('Escape');
    await standings.screenshot({ path: info.outputPath('to-ladder-standings.png') });
    expect(
      (
        await new AxeBuilder({ page })
          .include('.qualification-progress')
          .withTags(['wcag2a', 'wcag2aa'])
          .analyze()
      ).violations,
    ).toEqual([]);
  });

for (const theme of ['dark', 'light'])
  for (const width of [390, 1440])
    test(`live ticket follows results and switches winner at ${width}px in ${theme}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
      const fixture = await mockEvent(page, { role: 'player' });
      const { match, ownPrevious } = ladderEvent(fixture);
      const data = fixture.responses['eventOps.snapshot'] as PublicEventSnapshot;
      Object.assign(data.settings, { scoreReportingMode: 'first_report' });
      Object.assign(data, { sharedDispatch: true, announcements: [] });
      Object.assign(match, {
        nativeRound: 2,
        stage: 'group',
        stationId: null,
        callLocation: 'Back table',
        player2Name: 'The Unstoppable Controller Collector',
      });
      Object.assign(ownPrevious, { nativeRound: 1, stage: 'group' });
      await page.goto(`/play/${PLAN_ID}?player=${match.player1Id}`);
      const ticket = page.getByRole('region', { name: 'Your next match' });
      await expect(ticket.locator('.ticket-call')).not.toContainText(/Back table|Ladder round/);
      const rounds = ticket.getByRole('navigation', { name: 'Browse tournament rounds' });
      await expect(rounds.getByRole('button', { name: /R1.*W 2–1/ })).toBeEnabled();
      await expect(rounds.getByRole('button', { name: /R3/ })).toBeDisabled();
      await rounds.getByRole('button', { name: /R1/ }).press('Enter');
      await expect(page.locator('[data-path-target]')).toBeFocused();
      await expect(rounds.getByRole('button', { name: /R2/ })).toHaveAttribute(
        'aria-current',
        'step',
      );
      await ticket.getByRole('button', { name: 'Report score' }).click();
      const form = width === 390 ? ticket : page.getByRole('dialog', { name: 'Submit match' });
      await expect(form.getByText('Recent results')).toHaveCount(0);
      const winner = form.getByRole('group', { name: 'Who won?' });
      await winner.getByRole('button').last().press('Enter');
      await form.getByRole('button', { name: '2–1', exact: true }).click();
      const submit = form.getByRole('button', { name: 'Submit result' });
      await expect(submit).toHaveAccessibleDescription(`${match.player2Name} wins 2–1`);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      ).toBe(true);
      await page.screenshot({ path: info.outputPath('ticket-winner.png') });
      await winner.getByRole('button').first().click();
      await expect(submit).toBeDisabled();
      await expect(form.getByRole('button', { name: '2–1', exact: true })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
      const audit = await new AxeBuilder({ page })
        .include(width === 390 ? '#my-matches' : '[role=dialog]')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
        .analyze();
      expect(audit.violations).toEqual([]);
    });

for (const width of [390, 1440])
  test(`signed-out ticket has one route back from sign-in at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 844 });
    const fixture = await mockEvent(page);
    const { match } = ladderEvent(fixture);
    const data = fixture.responses['eventOps.snapshot'] as PublicEventSnapshot;
    Object.assign(data.settings, { scoreReportingMode: 'first_report' });
    Object.assign(data, { sharedDispatch: true, announcements: [] });
    Object.assign(match, { nativeRound: 2, stage: 'group', stationId: null });
    const streams: string[] = [];
    page.on('request', (r) => {
      if (new URL(r.url()).pathname === '/api/live') streams.push(r.url());
    });
    await page.goto(`/play/${PLAN_ID}?player=${match.player1Id}`);
    const ticket = page.getByRole('region', { name: 'Your next match' });
    await ticket.getByRole('button', { name: 'Report score' }).press('Enter');
    const surface = width === 390 ? ticket : page.getByRole('dialog', { name: 'Submit match' });
    const signIn = surface.getByRole('link', { name: 'Sign in to report' });
    await expect(signIn).toBeVisible();
    const url = new URL(await signIn.evaluate((el) => (el as HTMLAnchorElement).href));
    expect(url.pathname).toBe('/login');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      play: PLAN_ID,
      player: match.player1Id,
    });
    await expect(surface.getByText(/Scan the event QR/)).toHaveCount(1);
    await expect(
      surface.getByText(/Reporting is unavailable|Recent results|Who won\?/),
    ).toHaveCount(0);
    await expect(page.getByText('Order entering round')).toHaveCount(0);
    expect(streams).toEqual([]);
    await page.screenshot({ path: info.outputPath('sign-in-ticket.png') });
  });

for (const [width, theme] of [
  [390, 'light'],
  [1440, 'dark'],
] as const)
  test(`live ladder scorelines at ${width}px retain scores when a portrait is missing`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
    const fixture = await mockEvent(page, { role: 'player' });
    const { match, ownPrevious } = ladderEvent(fixture);
    Object.assign(fixture.snapshot.settings, { scoreReportingMode: 'first_report' });
    Object.assign(fixture.snapshot, {
      sharedDispatch: { capacity: 5, active: 1, overCapacity: 0 },
    });
    Object.assign(match, { called: true, started: false, stationId: null, callLocation: null });
    Object.assign(ownPrevious, { player1Characters: ['bowser'], player2Characters: [] });
    await page.goto(`/play/${PLAN_ID}?player=${match.player1Id}`);
    const ticket = page.getByRole('region', { name: 'Your next match' });
    await expect(ticket).toContainText('Playing now');
    await expect(ticket).not.toContainText(/ordinary setup|open setup|Called/);
    await page.getByRole('tab', { name: 'Matches', exact: true }).click();
    const playing = page.locator(`[data-player-match-id="${match.id}"]`);
    await expect(playing.locator('.ops-match-meta')).toContainText('Playing now');
    await expect(playing).not.toContainText(/ordinary setup|open setup|Called/);
    await page.getByRole('tab', { name: 'Results', exact: true }).click();
    const result = page.locator(`[data-player-match-id="${ownPrevious.id}"]`);
    await expect(result.locator('.event-scoreline-art b')).toHaveText([
      String(ownPrevious.score1),
      String(ownPrevious.score2),
    ]);
    const art = result.locator('.event-scoreline-art img');
    await expect(art).toHaveCount(1);
    await art.scrollIntoViewIfNeeded();
    await expect
      .poll(() => art.evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBeGreaterThan(0);
    await expect(result.locator('[data-winner] b')).toHaveText('2');
    await ready(page);
    await page.screenshot({ path: info.outputPath('scoreline.png') });
    expect(
      (
        await new AxeBuilder({ page })
          .include('.ladder-matches')
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
          .analyze()
      ).violations,
    ).toEqual([]);
    expect(fixture.unexpected).toEqual([]);
  });

test('decorations keep literal labels and the round summary belongs to the selected player', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 760 });
  const fixture = await mockEvent(page, { role: 'player' });
  const { match } = ladderEvent(fixture);
  await page.addInitScript(() => localStorage.setItem('nemesis.smashmas', 'on'));
  await page.goto(`/play/${PLAN_ID}`);
  const personal = page.getByRole('region', { name: 'Your next match' });
  await expect(personal.getByRole('heading', { name: 'Find your match' })).toBeVisible();
  await expect(personal.getByRole('navigation')).toHaveCount(0);
  await chooseOption(
    personal.getByRole('combobox', { name: 'Find your matches' }),
    match.player1Id!,
  );
  const call = personal.locator('.ticket-call');
  await expect(call).toContainText(match.player2Name!);
  await ready(page);
  await page.screenshot({ path: info.outputPath('smashmas-ticket.png'), fullPage: true });
  await expect(call).toContainText('Playing now');
  await expect(personal.getByRole('heading', { name: 'Your matches', exact: true })).toBeVisible();
  await expect(personal.getByRole('heading', { name: 'Your rounds' })).toBeVisible();
  await expect(
    personal.getByRole('navigation', { name: 'Browse tournament rounds' }),
  ).toBeVisible();
  await expect(personal.getByRole('button', { name: 'Report score' })).toBeVisible();
  await expect(page.locator('.smashmas-term')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Ladder rounds' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Stage 1 – Ladder', selected: true })).toBeVisible();
  await expect(call).toContainText(match.player2Name!);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  expect(fixture.unexpected).toEqual([]);
});

test('signed-in phone keeps a rejected guest pass stable while checking again', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  const fixture = await mockEvent(page, { role: 'player' });
  const { match } = ladderEvent(fixture);
  await page.addInitScript(
    (id) =>
      localStorage.setItem(
        `nemesis:guest:${id}`,
        JSON.stringify({ sessionToken: 'saved-venue-pass'.repeat(3), expiresAt: null }),
      ),
    PLAN_ID,
  );
  let checks = 0;
  let release!: () => void;
  const retry = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/trpc/eventOps.guests.matches*', async (route) => {
    if (++checks === 2) await retry;
    const error = {
      error: {
        message: 'Guest access expired or is unavailable.',
        code: -32003,
        data: { code: 'FORBIDDEN', httpStatus: 403 },
      },
    };
    await route.fulfill({
      status: 403,
      json: new URL(route.request().url()).searchParams.has('batch') ? [error] : error,
    });
  });
  await page.goto(`/play/${PLAN_ID}?player=${match.player1Id}`);
  const ticket = page.getByRole('region', { name: 'Your next match' });
  const report = ticket.getByRole('button', { name: 'Report score' });
  await report.click();
  await expect(ticket).toContainText('Use signed-in reporting');
  await expect(page.getByText('Reporting access', { exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  const refresh = page.getByRole('heading', { name: 'Refresh your guest pass' });
  await expect(refresh).toBeVisible();
  await ready(page);
  const position = await refresh.boundingBox();
  await page.clock.fastForward(10_100);
  await expect.poll(() => checks).toBe(2);
  await ready(page);
  await expect(refresh).toBeVisible();
  expect(await refresh.boundingBox()).toEqual(position);
  await expect(page.locator('.guest-pass-expiry')).toHaveCount(0);
  await expect(report).toHaveAttribute('aria-expanded', 'true');
  await expect(ticket.getByRole('group')).toHaveCount(0);
  release();
  const useAccount = page.getByRole('button', { name: 'Use signed-in reporting' });
  await useAccount.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('denied-pass.png') });
  await useAccount.press('Enter');
  await expect(refresh).toHaveCount(0);
  await expectAttendeeScoreFields(ticket, match.player1Name!, match.player2Name!);
  await page.clock.fastForward(10_100);
  await expect.poll(() => checks).toBeGreaterThanOrEqual(3);
  await expect(page.getByText('Reporting access', { exact: true })).toHaveCount(0);
  await expect(refresh).toHaveCount(0);
  await expect(report).toHaveAttribute('aria-expanded', 'true');
  expect(fixture.submissions).toEqual([]);
  expect(fixture.unexpected).toEqual([]);
});
