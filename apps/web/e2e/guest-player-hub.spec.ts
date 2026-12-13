import { chooseScore, chooseOption, matchCard } from '../test-support/controls';
import { expect, test, type APIRequestContext } from '@playwright/test';

type Match = {
  id: string;
  label: string;
  status: string;
  revision: number;
  division: string;
  poolIndex: number | null;
  player1Id: string;
  player2Id: string;
  score1: number | null;
  score2: number | null;
  winnerId: string | null;
  resultUpdatedAt: string | null;
  availability: { canStart: boolean };
};
type Snapshot = {
  plan: { bracketMode: string };
  matches: Match[];
  stations: { id: string; name: string; status: string }[];
};
async function signIn(request: APIRequestContext, email: string) {
  const response = await request.post('/api/auth/sign-in/email', {
    data: { email, password: 'devpassword123' },
  });
  expect(response.ok(), await response.text()).toBe(true);
}
async function query<T>(request: APIRequestContext, procedure: string, input?: object): Promise<T> {
  const response = await request.get(`/api/trpc/${procedure}`, {
    params: input ? { input: JSON.stringify(input) } : {},
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).result.data as T;
}
async function mutate<T = unknown>(
  request: APIRequestContext,
  procedure: string,
  data: object,
): Promise<T> {
  const response = await request.post(`/api/trpc/${procedure}`, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).result.data as T;
}
async function freshEvent(request: APIRequestContext, suffix: string) {
  const plans = await query<{ id: string; name: string }[]>(request, 'admin.eventPlanner.plans');
  const source = plans.find((plan) => plan.name === 'Nemesis · Rehearsal Night')!;
  const roster = await query<{
    entries: { playerId: string; playerName: string; companyId: string | null }[];
  }>(request, 'admin.eventPlanner.plan', { planId: source.id });
  const created = await mutate<{ planId: string }>(request, 'admin.eventPlanner.createPlan', {
    name: `Night regression ${suffix} ${Date.now()}`,
    bracketMode: 'native',
    eventDate: new Date().toISOString(),
    upperTargetSize: 9,
    rows: roster.entries.map((entry, index) => ({
      lineNumber: index + 1,
      rawInput: entry.playerName,
      cleanedName: entry.playerName,
      playerId: entry.playerId,
      companyId: entry.companyId ?? null,
      resolutionMethod: 'manual',
      divisionPreference: 'auto',
    })),
  });
  for (const procedure of [
    'admin.eventPlanner.freezeRoster',
    'admin.eventPlanner.generatePools',
    'eventOps.prepare',
  ])
    await mutate(request, procedure, created);
  await mutate(request, 'eventOps.softLockPools', { ...created, confirm: true });
  await mutate(request, 'eventOps.settings', { ...created, published: true, playerReports: true });
  return { ...created, snapshot: await query<Snapshot>(request, 'eventOps.snapshot', created) };
}

test('signed-out player hub browses without a pass and reuses a venue pass across live-board navigation', async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  await signIn(page.request, 'admin@smashclub.dev');
  const { planId, snapshot } = await freshEvent(page.request, 'guest hub');
  await mutate(page.request, 'eventOps.guests.configure', {
    planId,
    enabled: true,
    showOnOverlay: false,
  });
  const guest = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  try {
    const visitor = await guest.newPage();
    await visitor.goto(`/play/${planId}?pool=upper%3A0`);
    await visitor.getByRole('tab', { name: 'Matches', exact: true }).click();
    await expect(visitor.getByText(/scan a guest reporting QR or ask a TO/)).toBeVisible();
    await expect(visitor.getByLabel('Your pool')).toHaveAttribute('data-value', 'upper:0');
    const focusedPlayer = snapshot.matches[0]!.player1Id;
    await chooseOption(visitor.getByLabel('Find your matches'), focusedPlayer);
    await expect(visitor.getByLabel('Match view', { exact: true })).toHaveAttribute(
      'data-value',
      'mine',
    );
    await expect(visitor.getByRole('heading', { name: /’s matches$/ })).toBeVisible();
    const focusedCards = visitor.locator('article.ops-match');
    await expect(focusedCards).toHaveCount(
      snapshot.matches.filter(
        (match) => match.player1Id === focusedPlayer || match.player2Id === focusedPlayer,
      ).length,
    );
    await expect(visitor.getByRole('tab', { name: 'Matches', selected: true })).toBeVisible();
    await expect(focusedCards.locator('.ui-result-choice')).toHaveCount(0);
    await visitor.getByRole('tab', { name: 'Pools', exact: true }).click();
    const stations = visitor.getByRole('heading', { name: 'Your stations' });
    const ticket = visitor.getByRole('region', { name: 'Your next match' });
    await expect(stations).toBeVisible();
    await expect(ticket).toBeVisible();
    const ticketBox = (await ticket.boundingBox())!;
    expect(ticketBox.y + ticketBox.height).toBeLessThanOrEqual((await stations.boundingBox())!.y);
    await visitor.reload();
    await expect(visitor.getByLabel('Find your matches')).toHaveAttribute(
      'data-value',
      focusedPlayer,
    );
    await visitor.getByRole('tab', { name: 'Matches', exact: true }).click();
    await expect(visitor.getByLabel('Match view', { exact: true })).toHaveAttribute(
      'data-value',
      'mine',
    );
    await chooseOption(visitor.getByLabel('Find your matches'), '');
    await expect(visitor.getByLabel('Match view', { exact: true })).toHaveAttribute(
      'data-value',
      'matches',
    );
    await visitor.screenshot({
      path: testInfo.outputPath('guest-no-account-mobile.png'),
      fullPage: true,
    });
    expect(
      await visitor.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    ).toBe(true);
    const invitation = await mutate<{ token: string }>(page.request, 'eventOps.guests.invitation', {
      planId,
    });
    await visitor.goto(
      `/guest/${planId}?pool=upper%3A0#token=${encodeURIComponent(invitation.token)}`,
    );
    await visitor.getByRole('tab', { name: 'Matches', exact: true }).click();
    await expect(visitor.locator('.guest-pass-expiry')).toContainText('valid until revoked');
    await expect.poll(() => new URL(visitor.url()).hash).toBe('');
    await visitor.getByRole('tab', { name: 'Pools', exact: true }).click();
    await expect(visitor.getByRole('tab', { name: 'Pools', selected: true })).toBeVisible();
    await expect(visitor.getByRole('heading', { name: 'Pool progress & standings' })).toBeVisible();
    await expect(visitor.getByLabel('Your pool')).toHaveAttribute('data-value', 'upper:0');
    await visitor.getByRole('tab', { name: 'Matches', exact: true }).click();
    await expect(visitor.locator('.guest-pass-expiry')).toContainText('valid until revoked');
    await expect(visitor.getByLabel('Your pool')).toHaveAttribute('data-value', 'upper:0');
    await chooseOption(visitor.getByLabel('Match view', { exact: true }), 'matches');
    await expect(visitor.locator('article.ops-match .ui-result-choice').first()).toBeVisible();
    await visitor.evaluate((id) => {
      const key = `nemesis:guest:${id}`;
      const pass = JSON.parse(localStorage.getItem(key)!);
      pass.expiresAt = new Date(Date.now() - 1000).toISOString();
      localStorage.setItem(key, JSON.stringify(pass));
    }, planId);
    await visitor.reload();
    await expect(
      visitor.getByRole('heading', { name: 'Your guest pass has expired' }),
    ).toBeVisible();
    await visitor.getByRole('tab', { name: 'Matches', exact: true }).click();
    await chooseOption(visitor.getByLabel('Match view', { exact: true }), 'matches');
    expect(await visitor.locator('article.ops-match').count()).toBeGreaterThan(0);
    await expect(visitor.locator('article.ops-match .ui-result-choice')).toHaveCount(0);
    await visitor.goto(`/guest/${planId}#token=invalid`);
    await expect(visitor.locator('.error-text')).toBeVisible();
    await visitor.getByRole('tab', { name: 'Pools', exact: true }).click();
    await expect(
      visitor.getByRole('heading', { name: 'Find your station', exact: true }),
    ).toBeVisible();
    await visitor.goto(`/guest/${planId}#token=${encodeURIComponent(invitation.token)}`);
    await visitor.getByRole('tab', { name: 'Matches', exact: true }).click();
    await expect(visitor.locator('.guest-pass-expiry')).toContainText('valid until revoked');
    await mutate(page.request, 'eventOps.guests.configure', {
      planId,
      enabled: false,
      showOnOverlay: false,
    });
    await expect(visitor.getByRole('heading', { name: 'Refresh your guest pass' })).toBeVisible();
    await visitor.getByRole('tab', { name: 'Pools', exact: true }).click();
    await expect(
      visitor.getByRole('heading', { name: 'Find your station', exact: true }),
    ).toBeVisible();
    await expect(visitor.locator('article.ops-match .ui-result-choice')).toHaveCount(0);
    await mutate(page.request, 'eventOps.settings', {
      planId,
      published: false,
      playerReports: true,
    });
    await expect(visitor.getByRole('alert')).toContainText(
      'This event is unavailable or has not been published.',
    );
    await expect(visitor.locator('article.ops-match')).toHaveCount(0);
  } finally {
    await guest.close();
  }
});

test('guest access survives browser revisits and hours, retains passes on network errors, and resets without stale access', async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page.request, 'admin@smashclub.dev');
  const { planId } = await freshEvent(page.request, 'durable guest pass');
  await mutate(page.request, 'eventOps.guests.configure', {
    planId,
    enabled: true,
    showOnOverlay: false,
  });
  const invitation = await mutate<{ token: string; expiresAt: string | null }>(
    page.request,
    'eventOps.guests.invitation',
    { planId },
  );
  expect(invitation.expiresAt).toBeNull();
  let context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  try {
    const first = await context.newPage();
    await first.goto(`/guest/${planId}#token=${encodeURIComponent(invitation.token)}`);
    await first.getByRole('tab', { name: 'Matches', exact: true }).click();
    await expect(first.locator('.guest-pass-expiry')).toContainText('valid until revoked');
    const persisted = await context.storageState();
    await context.close();
    context = await browser.newContext({
      baseURL,
      storageState: persisted,
      viewport: { width: 390, height: 844 },
    });
    const returned = await context.newPage();
    await returned.clock.install({ time: new Date(Date.now() + 8 * 60 * 60_000) });
    await returned.goto(`/play/${planId}`);
    await returned.getByRole('tab', { name: 'Matches', exact: true }).click();
    await expect(returned.locator('.guest-pass-expiry')).toContainText('valid until revoked');
    await chooseOption(returned.getByLabel('Match view', { exact: true }), 'matches');
    await expect(returned.locator('article.ops-match .ui-result-choice').first()).toBeVisible();
    const guestRead = /\/api\/trpc\/[^?]*eventOps\.guests\.matches/;
    await returned.route(guestRead, (route) => route.abort('failed'));
    await expect(
      returned.getByText('Reporting connection interrupted.', { exact: false }),
    ).toBeVisible();
    expect(
      await returned.evaluate((id) => localStorage.getItem(`nemesis:guest:${id}`) !== null, planId),
    ).toBe(true);
    await expect(returned.getByRole('heading', { name: 'Refresh your guest pass' })).toHaveCount(0);
    await returned.unroute(guestRead);
    await expect(
      returned.getByText('Reporting connection interrupted.', { exact: false }),
    ).toHaveCount(0);
    await mutate(page.request, 'eventOps.settings', {
      planId,
      published: false,
      playerReports: true,
    });
    await expect(returned.getByRole('alert')).toContainText('This event is unavailable');
    expect(
      await returned.evaluate((id) => localStorage.getItem(`nemesis:guest:${id}`) !== null, planId),
    ).toBe(true);
    await mutate(page.request, 'eventOps.settings', {
      planId,
      published: true,
      playerReports: true,
    });
    await returned.getByRole('tab', { name: 'Matches', exact: true }).click();
    await expect(returned.locator('.guest-pass-expiry')).toContainText('valid until revoked');
    await expect(returned.locator('article.ops-match .ui-result-choice').first()).toBeVisible();
    await mutate(page.request, 'eventOps.guests.rotate', { planId });
    await expect(returned.getByRole('heading', { name: 'Refresh your guest pass' })).toBeVisible();
    // Saved credentials are always revalidated, including after a reset.
    expect(
      await returned.evaluate((id) => localStorage.getItem(`nemesis:guest:${id}`) !== null, planId),
    ).toBe(true);
    await expect(returned.locator('article.ops-match .ui-result-choice')).toHaveCount(0);
    expect(await returned.locator('article.ops-match').count()).toBeGreaterThan(0);
    const replacement = await mutate<{ token: string }>(
      page.request,
      'eventOps.guests.invitation',
      { planId },
    );
    await returned.goto(`/guest/${planId}#token=${encodeURIComponent(replacement.token)}`);
    await returned.getByRole('tab', { name: 'Matches', exact: true }).click();
    await expect(returned.locator('.guest-pass-expiry')).toContainText('valid until revoked');
    await chooseOption(returned.getByLabel('Match view', { exact: true }), 'matches');
    await expect(returned.locator('article.ops-match .ui-result-choice').first()).toBeVisible();
  } finally {
    await context.close();
  }
});

test('a selected attendee keeps their draft through board navigation and clearing a player, with selection restored on a revisit', async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  await signIn(page.request, 'admin@smashclub.dev');
  const { planId, snapshot } = await freshEvent(page.request, 'personal board draft');
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  try {
    await signIn(context.request, 'player@smashclub.dev');
    const attendee = await context.newPage();
    const match = snapshot.matches.find((item) => item.status === 'ready')!;
    await attendee.goto(`/play/${planId}?player=${match.player1Id}`);
    await attendee.getByRole('tab', { name: 'Matches', exact: true }).click();
    const card = matchCard(attendee, match.id);
    await chooseScore(card, 0, '2–0');
    for (const section of ['Brackets', 'Pools', 'Results']) {
      await attendee.getByRole('tab', { name: section, exact: true }).click();
      await attendee.getByRole('tab', { name: 'Matches', exact: true }).click();
      await expect(card.getByRole('button', { name: '2–0', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    }
    await expect(attendee.locator('#event-pools .event-pool')).toHaveCount(1);
    await chooseOption(attendee.getByLabel('Find your matches'), '');
    await expect(card.getByRole('button', { name: '2–0', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(attendee.getByLabel('Find your matches')).toHaveAttribute('data-value', '');
    expect(new URL(attendee.url()).searchParams.has('player')).toBe(false);
    await chooseOption(attendee.getByLabel('Find your matches'), match.player1Id);
    await expect(card.getByRole('button', { name: '2–0', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await card.getByRole('button', { name: 'Confirm result' }).click();
    await expect(card.getByRole('status')).toHaveText('Your report: 2 – 0 · Confirmed result');
    await attendee.reload();
    await attendee.getByRole('tab', { name: 'Matches', exact: true }).click();

    await expect(attendee.getByLabel('Find your matches')).toHaveAttribute(
      'data-value',
      match.player1Id,
    );
    await expect(card).toContainText('Your report: 2');
    await attendee.screenshot({
      path: testInfo.outputPath('personal-board-real-api-phone.png'),
      fullPage: true,
    });
    await chooseOption(attendee.getByLabel('Find your matches'), '');
    await attendee.reload();
    await attendee.getByRole('tab', { name: 'Matches', exact: true }).click();

    await expect(attendee.getByLabel('Find your matches')).toHaveAttribute('data-value', '');
    expect(
      await attendee.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
    ).toBe(true);
  } finally {
    await context.close();
  }
});

test('QR and unlinked attendees can read a result but cannot edit or dispute it', async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  await signIn(page.request, 'admin@smashclub.dev');
  const { planId, snapshot } = await freshEvent(page.request, 'dispute UI');
  await mutate(page.request, 'eventOps.settings', {
    planId,
    published: true,
    playerReports: true,
    scoreReportingMode: 'approve_unless_disputed',
  });
  await mutate(page.request, 'eventOps.guests.configure', {
    planId,
    enabled: true,
    showOnOverlay: false,
  });
  const invitation = await mutate<{ token: string }>(page.request, 'eventOps.guests.invitation', {
    planId,
  });
  const first = snapshot.matches.find((match) => match.status === 'ready')!;
  const reporter = await browser.newContext({ baseURL });
  const second = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  const attendee = await browser.newContext({ baseURL });
  try {
    const guest = await reporter.newPage();
    await guest.goto(`/guest/${planId}#token=${encodeURIComponent(invitation.token)}`);
    await guest.getByRole('tab', { name: 'Matches', exact: true }).click();
    await chooseOption(guest.getByLabel('Match view', { exact: true }), 'matches');
    const card = matchCard(guest, first.id);
    await chooseScore(card, 0, '2–1');
    await card.getByRole('button', { name: 'Confirm result', exact: true }).click();
    await expect(card).toContainText('Confirmed result: 2 – 1');
    const other = await second.newPage();
    await other.goto(`/guest/${planId}#token=${encodeURIComponent(invitation.token)}`);
    await other.getByRole('tab', { name: 'Matches', exact: true }).click();
    await chooseOption(other.getByLabel('Match view', { exact: true }), 'results');
    const otherCard = matchCard(other, first.id);
    await expect(
      otherCard.getByRole('button', { name: /Confirm recorded|different score/ }),
    ).toHaveCount(0);
    await expect(otherCard).toContainText('Confirmed result: 2 – 1');
    await other.screenshot({
      path: testInfo.outputPath('guest-dispute-mobile.png'),
      fullPage: true,
    });
    expect(await other.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    await signIn(attendee.request, 'player@smashclub.dev');
    const signed = await attendee.newPage();
    await signed.goto(`/play/${planId}`);
    await signed.getByRole('tab', { name: 'Matches', exact: true }).click();
    await chooseOption(signed.getByLabel('Match view', { exact: true }), 'results');
    const signedCard = matchCard(signed, first.id);
    await expect(signedCard).toContainText('Confirmed result: 2 – 1');
    await expect(
      signedCard.getByRole('button', { name: /Confirm recorded|different score/ }),
    ).toHaveCount(0);
    const official = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
    expect(official.matches.find((match) => match.id === first.id)).toMatchObject({
      status: 'complete',
      score1: 2,
      score2: 1,
    });
  } finally {
    await reporter.close();
    await second.close();
    await attendee.close();
  }
});

test('real account and guest score drafts recover in one tab and clear on identity changes', async ({
  page,
  browser,
  baseURL,
}) => {
  await signIn(page.request, 'admin@smashclub.dev');
  const { planId, snapshot } = await freshEvent(page.request, 'score recovery');
  await mutate(page.request, 'eventOps.guests.configure', {
    planId,
    enabled: true,
    showOnOverlay: false,
  });
  const { token } = await mutate<{ token: string }>(page.request, 'eventOps.guests.invitation', {
    planId,
  });
  const match = snapshot.matches.find(({ status }) => status === 'ready')!;
  const url = `/play/${planId}?player=${match.player1Id}&match=${match.id}`;
  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  try {
    await signIn(context.request, 'player@smashclub.dev');
    const player = await context.newPage();
    await player.goto(url);
    const card = player.locator(`[data-player-match-id="${match.id}"]`);
    const fillDraft = async () => {
      await chooseScore(card, 0, '2–1');
      await card.getByRole('button', { name: 'Add characters (optional)' }).click();
      await chooseOption(player.getByRole('dialog').getByRole('combobox').first(), 'fox');
      await player.keyboard.press('Escape');
    };
    const expectDraft = async () => {
      await expect(card.getByRole('button', { name: '2–1', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(card.getByRole('button', { name: 'Edit characters (1)' })).toBeVisible();
    };
    const expectClean = async () => {
      await expect(
        card.getByRole('group', { name: 'Who won?' }).getByRole('button', { pressed: true }),
      ).toHaveCount(0);
      await expect(card.getByRole('button', { name: 'Add characters (optional)' })).toBeVisible();
    };
    await fillDraft();
    await player.reload();
    await expectDraft();

    // A tab opened by this tab can inherit a browser sessionStorage copy.
    const popupEvent = player.waitForEvent('popup');
    await player.evaluate((target) => window.open(target, '_blank'), url);
    const popup = await popupEvent;
    const popupScore = popup
      .locator(`[data-player-match-id="${match.id}"]`)
      .getByRole('group', { name: 'Who won?' })
      .getByRole('button')
      .first();
    await expect(popupScore).toHaveAttribute('aria-pressed', 'false');
    await popup.reload();
    await expect(popupScore).toHaveAttribute('aria-pressed', 'false');
    await popup.close();

    const storedDraft = () =>
      player.evaluate(() =>
        Object.keys(sessionStorage).some((key) => key.startsWith('nemesis:score-drafts:')),
      );
    await player.getByRole('link', { name: 'Home', exact: true }).click();
    await expect.poll(storedDraft).toBe(true);
    await player.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(player.getByRole('link', { name: 'Sign in', exact: true })).toBeVisible();
    await expect.poll(storedDraft).toBe(false);
    await signIn(context.request, 'player@smashclub.dev');
    await player.goto(url);
    await expectClean();

    await player.goto(`${url}#token=${encodeURIComponent(token)}`);
    await expect(player.getByText('Reporting with your venue guest pass.')).toBeVisible();
    await expect.poll(() => new URL(player.url()).hash).toBe('');
    await fillDraft();
    await player.reload();
    await expectDraft();

    await expect(player.getByRole('button', { name: 'Reporting access' })).toHaveCount(0);
    await player.getByRole('button', { name: 'Use signed-in reporting' }).click();
    await expectClean();
    await fillDraft();
    await player.reload();
    await expect(player.getByText('Reporting with your signed-in account.')).toBeVisible();
    await expectDraft();

    // Redeeming again creates a different server-verified guest identity.
    await player.goto(`${url}#token=${encodeURIComponent(token)}`);
    await expect(player.getByText('Reporting with your venue guest pass.')).toBeVisible();
    await expectClean();
    await fillDraft();
    await player.goto(`${url}#token=${encodeURIComponent(token)}`);
    await expectClean();
    await player.reload();
    await expectClean();

    const current = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
    expect(current.matches.find(({ id }) => id === match.id)).toMatchObject({
      revision: match.revision,
      score1: match.score1,
      score2: match.score2,
    });
  } finally {
    await context.close();
  }
});
