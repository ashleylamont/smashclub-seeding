import { expect, test, type APIRequestContext } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { chooseOption, chooseScore } from '../test-support/controls';

type Source = {
  poolId: string;
  poolIndex: number;
  division: string;
  place: number;
  status: string;
};
type Match = {
  id: string;
  label: string;
  revision: number;
  status: string;
  nativeBracketId: string | null;
  player1Id: string | null;
  player2Id: string | null;
  player1Name: string;
  player2Name: string;
  player1Qualifier?: Source;
  player2Qualifier?: Source;
  qualificationBlocks?: Source[];
  poolIndex: number | null;
  score1: number | null;
  score2: number | null;
  winnerId: string | null;
  outcome: string | null;
  called: boolean;
  started: boolean;
};
type Snapshot = {
  matches: Match[];
  plan: { status: string; resultsSlug: string | null };
  poolSchedules: { poolIndex: number; active: boolean }[];
};
type Live = {
  matches: Match[];
  settings: { resourceRevision: number };
  pools: {
    id: string;
    index: number;
    entrantIds: string[];
    order: string[] | null;
    active: boolean;
  }[];
};
async function query<T>(request: APIRequestContext, procedure: string, input: object): Promise<T> {
  const response = await request.get(`/api/trpc/${procedure}`, {
    params: { input: JSON.stringify(input) },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).result.data as T;
}
async function mutate<T = unknown>(
  request: APIRequestContext,
  procedure: string,
  input: object,
): Promise<T> {
  const response = await request.post(`/api/trpc/${procedure}`, { data: input });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).result.data as T;
}
async function signIn(request: APIRequestContext, email: string) {
  const response = await request.post('/api/auth/sign-in/email', {
    data: { email, password: 'devpassword123' },
  });
  expect(response.ok(), await response.text()).toBe(true);
}

test('real native mixed-stage finals run a clear qualifier before its own pool tie is ruled', async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(180_000);
  await signIn(page.request, 'admin@smashclub.dev');
  const players = (
    await query<{ id: string; canonicalName: string; status: string }[]>(
      page.request,
      'admin.players',
      {},
    )
  )
    .filter((p) => p.status === 'active')
    .slice(0, 16);
  expect(players).toHaveLength(16);
  const { planId } = await mutate<{ planId: string }>(
    page.request,
    'admin.eventPlanner.createPlan',
    {
      name: 'Rolling finals mixed-stage rehearsal',
      eventDate: '2026-10-31T08:00:00Z',
      bracketMode: 'native',
      structure: 'pools_finals',
      rows: players.map((p, i) => ({
        lineNumber: i + 1,
        rawInput: p.canonicalName,
        cleanedName: p.canonicalName,
        playerId: p.id,
        companyId: null,
        resolutionMethod: 'manual',
      })),
    },
  );
  for (const procedure of [
    'admin.eventPlanner.freezeRoster',
    'admin.eventPlanner.generatePools',
    'eventOps.softLockPools',
  ])
    await mutate(page.request, procedure, {
      planId,
      ...(procedure === 'eventOps.softLockPools' ? { confirm: true } : {}),
    });
  await mutate(page.request, 'eventOps.settings', {
    planId,
    published: true,
    playerReports: true,
    scoreReportingMode: 'approve_unless_disputed',
  });
  let live = await query<Live>(page.request, 'eventOps.live.snapshot', { planId });
  expect(live.pools).toHaveLength(4);
  await mutate(page.request, 'eventOps.live.command', {
    planId,
    requestId: 'rolling-shared-capacity',
    command: {
      kind: 'configureDispatch',
      capacity: 2,
      reservedStationIds: [],
      expectedResourceRevision: live.settings.resourceRevision,
    },
  });
  live = await query<Live>(page.request, 'eventOps.live.snapshot', { planId });
  const heldPool = live.pools[2]!;
  await mutate(page.request, 'eventOps.live.command', {
    planId,
    requestId: 'hold-third-pool',
    command: {
      kind: 'poolResources',
      poolId: heldPool.id,
      active: false,
      stationIds: [],
      selfRun: false,
      autoAcceptScores: false,
      expectedResourceRevision: live.settings.resourceRevision,
    },
  });
  const firstPool = live.pools[0]!;
  const chosen = firstPool.entrantIds[0]!;

  // Reserve a pool-place field through the existing API before exercising its TO view.
  const rolling = await query<{ revisionToken: string }>(page.request, 'eventOps.native.preview', {
    planId,
  });
  await mutate(page.request, 'eventOps.native.generate', {
    planId,
    revisionToken: rolling.revisionToken,
  });
  await page.goto(`/admin/event-operations?plan=${planId}`);
  await page.getByRole('tab', { name: 'Standings / draw', exact: true }).click();
  const finals = page.locator('section.card').filter({
    has: page.getByRole('heading', { name: 'Championship and consolation', exact: true }),
  });
  await finals.getByRole('button', { name: 'Preview finals', exact: true }).click();
  await expect(finals).toContainText('will not shrink or reseed');
  await expect(finals).toContainText('Upper Pool A · place 1');
  await expect(finals.getByRole('button', { name: 'Finals already created' })).toBeDisabled();
  let snapshot = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
  expect(
    snapshot.matches
      .filter((m) => m.nativeBracketId)
      .every((m) => m.status === 'blocked' && m.outcome === null && m.winnerId === null),
  ).toBe(true);
  const topology = snapshot.matches.filter((m) => m.nativeBracketId).map((m) => m.id);
  const clearRoute = snapshot.matches.find((m) =>
    [m.player1Qualifier, m.player2Qualifier].some(
      (q) => q?.poolId === firstPool.id && q.place === 1,
    ),
  )!;
  const otherSource = [clearRoute.player1Qualifier, clearRoute.player2Qualifier].find(
    (q) => q && q.poolId !== firstPool.id,
  )!;
  const lastPool = live.pools.find((pool) => pool.id === otherSource.poolId)!;
  expect(lastPool.id).not.toBe(heldPool.id);

  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  try {
    await signIn(context.request, 'player@smashclub.dev');
    const phone = await context.newPage();
    await phone.goto(`/play/${planId}?player=${chosen}`);
    const brackets = phone.getByRole('tab', { name: 'Brackets', exact: true });
    const matches = phone.getByRole('tab', { name: 'Matches', exact: true });
    await brackets.click();
    await expect(
      phone.getByRole('heading', { name: 'Finals qualification', exact: true }),
    ).toBeVisible();
    await expect(phone.locator('.player-bracket-path')).toHaveCount(0);
    await phone
      .locator('#event-brackets')
      .getByRole('button', { name: 'Full draw & bracket standings', exact: true })
      .click();
    await expect(phone.locator('#event-brackets')).toContainText('Upper Pool A · place 1');
    await matches.click();
    for (const match of snapshot.matches.filter((m) => m.nativeBracketId))
      await expect(phone.locator('article.ops-match').filter({ hasText: match.label })).toHaveCount(
        0,
      );
    await brackets.click();
    await phone.screenshot({
      path: testInfo.outputPath('rolling-phone-before-qualification.png'),
      fullPage: true,
    });

    const finishPool = async (pool: Live['pools'][number], tie = false) => {
      const current = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
      for (const m of current.matches.filter(
        (m) => m.poolIndex === pool.index && m.nativeBracketId === null,
      )) {
        const a = pool.entrantIds.indexOf(m.player1Id!);
        const b = pool.entrantIds.indexOf(m.player2Id!);
        // Reverse just the middle-to-last set to leave the other three on one win each.
        const cycle = tie && Math.min(a, b) === 1 && Math.max(a, b) === 3;
        const first = a < b !== cycle;
        await mutate(page.request, 'eventOps.reportScore', {
          matchId: m.id,
          expectedRevision: m.revision,
          requestId: m.id,
          score1: first ? 2 : 0,
          score2: first ? 0 : 2,
          outcome: 'played',
        });
      }
    };
    await finishPool(firstPool, true);
    snapshot = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
    const assigned = snapshot.matches.find(
      (m) => m.nativeBracketId && [m.player1Id, m.player2Id].includes(chosen),
    )!;
    expect(assigned.id).toBe(clearRoute.id);
    expect(
      snapshot.matches.some((m) =>
        m.qualificationBlocks?.some(
          (q) => q.poolId === firstPool.id && q.place === 2 && q.status === 'pending',
        ),
      ),
    ).toBe(true);
    expect(
      (await query<Live>(page.request, 'eventOps.live.snapshot', { planId })).pools.find(
        (pool) => pool.id === firstPool.id,
      )!.order,
    ).toBeNull();
    expect(assigned.player1Id === null || assigned.player2Id === null).toBe(true);
    await phone.reload();
    await brackets.click();
    await expect(
      phone.getByRole('heading', { name: 'Your bracket path', exact: true }),
    ).toBeVisible();
    await matches.click();
    const personal = phone.locator(`[data-player-match-id="${assigned.id}"]`);
    await expect(personal).toContainText('Awaiting opponent');
    await expect(personal.getByRole('group', { name: 'Who won?' })).toHaveCount(0);

    await finishPool(lastPool);
    snapshot = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
    const ready = snapshot.matches.find((m) => m.id === assigned.id)!;
    expect(ready.status).toBe('ready');
    expect(ready.player1Id && ready.player2Id).toBeTruthy();
    expect(snapshot.poolSchedules.find((p) => p.poolIndex === heldPool.index)!.active).toBe(false);
    expect(
      snapshot.matches
        .filter((m) => m.poolIndex === heldPool.index && m.nativeBracketId === null)
        .every((m) => m.status !== 'complete'),
    ).toBe(true);
    await phone.reload();
    await matches.click();
    await expect(personal.getByRole('group', { name: 'Who won?' }).getByRole('button')).toHaveCount(
      2,
    );
    expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );

    await page.getByRole('tab', { name: 'Run matches', exact: true }).click();
    const desk = page.getByRole('region', { name: 'TO match queue', exact: true });
    const row = desk.locator(`[data-match-id="${ready.id}"]`);
    await row.getByRole('button', { name: 'Call match', exact: true }).click();
    await expect
      .poll(
        async () =>
          (await query<Snapshot>(page.request, 'eventOps.snapshot', { planId })).matches.find(
            (m) => m.id === ready.id,
          )!.called,
      )
      .toBe(true);
    await expect(desk).toContainText('1 / 2 in use');
    const actualIds = [ready.player1Id, ready.player2Id];
    // The call advances the resource revision on every match in the snapshot.
    snapshot = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
    const poolResult = snapshot.matches.find(
      (m) => m.nativeBracketId === null && m.poolIndex === firstPool.index,
    )!;
    // A later player report cannot alter the qualifier or put the live pairing on hold.
    const conflict = await context.request.post('/api/trpc/eventOps.reportScore', {
      data: {
        matchId: poolResult.id,
        expectedRevision: poolResult.revision,
        requestId: 'phone-source-conflict',
        score1: poolResult.score1 === 2 ? 0 : 2,
        score2: poolResult.score2 === 2 ? 0 : 2,
        outcome: 'played',
      },
    });
    expect(conflict.status()).toBe(409);
    expect(await conflict.text()).toContain('Ask a TO for corrections');
    snapshot = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
    const called = snapshot.matches.find((m) => m.id === ready.id)!;
    expect([called.player1Id, called.player2Id]).toEqual(actualIds);
    expect(called.status).toBe('playing');
    expect(called.qualificationBlocks ?? []).toEqual([]);
    expect(snapshot.matches.find((m) => m.id === poolResult.id)).toEqual(poolResult);
    await phone.reload();
    await matches.click();
    await expect(personal).toContainText('Playing now');
    await expect(personal).not.toContainText('under review');
    await chooseScore(personal, 0, '2–0');
    await personal.getByRole('button', { name: 'Confirm result', exact: true }).click();
    await expect
      .poll(
        async () =>
          (await query<Snapshot>(page.request, 'eventOps.snapshot', { planId })).matches.find(
            (m) => m.id === ready.id,
          )!.status,
      )
      .toBe('complete');
    snapshot = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
    expect(snapshot.matches.filter((m) => m.nativeBracketId).map((m) => m.id)).toEqual(topology);
    expect([
      snapshot.matches.find((m) => m.id === ready.id)!.player1Id,
      snapshot.matches.find((m) => m.id === ready.id)!.player2Id,
    ]).toEqual(actualIds);
    expect(snapshot.plan.status).toBe('underway');
    const cannotClose = await page.request.post('/api/trpc/eventOps.native.finalize', {
      data: { planId },
    });
    expect(cannotClose.status()).toBe(409);
    await phone.screenshot({
      path: testInfo.outputPath('rolling-phone-after-known-final.png'),
      fullPage: true,
    });
    const accessibility = await new AxeBuilder({ page: phone })
      .withTags(['wcag2a', 'wcag2aa'])
      .analyze();
    expect(accessibility.violations).toEqual([]);
    await phone.goto(`/play/${planId}?player=${firstPool.entrantIds[1]}`);
    await brackets.click();
    await expect(
      phone.getByRole('heading', { name: 'Finals qualification', exact: true }),
    ).toBeVisible();
    await expect(
      phone.getByRole('heading', { name: 'Your bracket path', exact: true }),
    ).toHaveCount(0);

    await page.goto(`/admin/event-planner?plan=${planId}&step=pools`);
    const ruling = page
      .locator('.pool-card')
      .filter({ hasText: 'Set wins decide the clear places' });
    await expect(ruling).toHaveCount(1);
    await expect(ruling.locator('.pool-place').first()).toContainText(
      ready.player1Id === chosen ? ready.player1Name : ready.player2Name,
    );
    await expect(ruling.getByRole('combobox')).toHaveCount(3);
    await expect(ruling.getByRole('button', { name: 'Record organiser ruling' })).toBeDisabled();
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const theme of ['dark', 'light']) {
        await page.evaluate((value) => localStorage.setItem('smashclub:theme', value), theme);
        await page.reload();
        await expect(ruling).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        ).toBe(true);
        expect(
          (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze())
            .violations,
        ).toEqual([]);
        await page.screenshot({
          path: testInfo.outputPath(`rolling-ruling-${theme}-${width}.png`),
          fullPage: true,
        });
      }
    }
    const tiePlaces = ruling.getByRole('combobox');
    const second = tiePlaces.nth(0);
    await second.press('Enter');
    const menu = page.getByRole('listbox');
    const choices = menu.getByRole('option');
    await expect(choices).toHaveCount(4);
    await expect(choices.first()).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(choices.nth(1)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(second).toHaveAttribute('data-value', firstPool.entrantIds[1]!);
    await chooseOption(tiePlaces.nth(1), firstPool.entrantIds[2]!);
    await chooseOption(tiePlaces.nth(2), firstPool.entrantIds[3]!);
    const submitRuling = ruling.getByRole('button', { name: 'Record organiser ruling' });
    await expect(submitRuling).toBeEnabled();
    await submitRuling.click();
    await expect
      .poll(
        async () =>
          (await query<Live>(page.request, 'eventOps.live.snapshot', { planId })).pools.find(
            (pool) => pool.id === firstPool.id,
          )!.order,
      )
      .toEqual(firstPool.entrantIds);
    const ruled = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
    const played = snapshot.matches.find((m) => m.id === ready.id)!;
    expect(ruled.matches.find((m) => m.id === ready.id)).toMatchObject({
      revision: played.revision,
      player1Id: played.player1Id,
      player2Id: played.player2Id,
      winnerId: played.winnerId,
      score1: played.score1,
      score2: played.score2,
      outcome: played.outcome,
    });

    await page.goto(`/admin/event-operations?plan=${planId}`);
    await expect(page.getByRole('region', { name: 'TO match queue', exact: true })).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath('rolling-to-mixed-stage-desktop.png'),
      fullPage: true,
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('region', { name: 'TO match queue', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
    await page.screenshot({
      path: testInfo.outputPath('rolling-to-mixed-stage-phone.png'),
      fullPage: true,
    });
  } finally {
    await context.close();
  }
});

test('organiser replays one played finals slot and the original remains visible as history', async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(180_000);
  await signIn(page.request, 'admin@smashclub.dev');
  const players = (
    await query<{ id: string; canonicalName: string; status: string }[]>(
      page.request,
      'admin.players',
      {},
    )
  )
    .filter(({ status }) => status === 'active')
    .slice(0, 16);
  expect(players).toHaveLength(16);
  const { planId } = await mutate<{ planId: string }>(
    page.request,
    'admin.eventPlanner.createPlan',
    {
      name: 'Played finals replay rehearsal',
      eventDate: '2026-10-31T08:00:00Z',
      bracketMode: 'native',
      structure: 'pools_finals',
      structureOptions: { roundRobinMeetings: 1, consolation: false },
      rows: players.map(({ id, canonicalName }, i) => ({
        lineNumber: i + 1,
        rawInput: canonicalName,
        cleanedName: canonicalName,
        playerId: id,
        companyId: null,
        resolutionMethod: 'manual',
      })),
    },
  );
  for (const procedure of [
    'admin.eventPlanner.freezeRoster',
    'admin.eventPlanner.generatePools',
    'eventOps.softLockPools',
  ])
    await mutate(page.request, procedure, {
      planId,
      ...(procedure === 'eventOps.softLockPools' ? { confirm: true } : {}),
    });
  await mutate(page.request, 'eventOps.settings', {
    planId,
    published: true,
    playerReports: true,
  });
  const live = await query<Live>(page.request, 'eventOps.live.snapshot', { planId });
  const snapshot = () => query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
  const report = (match: Match, winner: string) =>
    mutate(page.request, 'eventOps.reportScore', {
      matchId: match.id,
      expectedRevision: match.revision,
      requestId: crypto.randomUUID(),
      score1: match.player1Id === winner ? 2 : 1,
      score2: match.player2Id === winner ? 2 : 1,
      outcome: 'played',
    });
  for (const match of (await snapshot()).matches) {
    const pool = live.pools.find(({ index }) => index === match.poolIndex)!;
    await report(
      match,
      pool.entrantIds.find((id) => [match.player1Id, match.player2Id].includes(id))!,
    );
  }
  const drawArgs = { planId, seedPolicy: 'pool_place_whr_v1' };
  const draw = await query<{ revisionToken: string }>(
    page.request,
    'eventOps.native.preview',
    drawArgs,
  );
  await mutate(page.request, 'eventOps.native.generate', {
    ...drawArgs,
    revisionToken: draw.revisionToken,
  });
  const firstPool = live.pools[0]!;
  const alice = firstPool.entrantIds[1]!;
  const bea = firstPool.entrantIds[2]!;
  const drawn = await snapshot();
  const original = drawn.matches.find((match) =>
    [match.player1Qualifier, match.player2Qualifier].some(
      (qualifier) => qualifier?.poolId === firstPool.id && qualifier.place === 2,
    ),
  )!;
  const originalNames = [original.player1Name, original.player2Name];
  const chris = original.player1Id === alice ? original.player2Id : original.player1Id;
  const source = drawn.matches.find(
    (match) =>
      !match.nativeBracketId &&
      [match.player1Id, match.player2Id].includes(alice) &&
      [match.player1Id, match.player2Id].includes(bea),
  )!;
  await report(original, alice);

  await page.goto(`/operate/${planId}?view=history`);
  const item = page
    .getByRole('list', { name: 'Recorded event changes' })
    .getByRole('listitem')
    .filter({ hasText: source.label })
    .filter({ hasText: source.player1Name })
    .filter({ hasText: source.player2Name });
  await item.getByRole('button', { name: 'Open match' }).click();
  const card = page.locator('article.ops-match:visible').filter({ hasText: source.label });
  await card.getByRole('button', { name: 'Correct score' }).click();
  await card
    .getByRole('spinbutton')
    .nth(0)
    .fill(source.player1Id === bea ? '2' : '1');
  await card
    .getByRole('spinbutton')
    .nth(1)
    .fill(source.player2Id === bea ? '2' : '1');
  await card.getByRole('button', { name: 'Review finals replay' }).click();
  const review = card.getByRole('region', { name: 'Finals replay review' });
  await expect(review).toContainText('Played set kept in history');
  await expect(review).toContainText('Replay pairing');
  await card.getByRole('textbox', { name: 'Reason for replay' }).fill('Checked both pool slips');
  await card.getByRole('button', { name: 'Correct score and create replay' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByText('Pool score corrected · replay pairing created')).toBeVisible();

  const changed = await snapshot();
  expect(changed.matches.some(({ id }) => id === original.id)).toBe(false);
  const replay = changed.matches.find(
    (match) =>
      match.nativeBracketId === original.nativeBracketId &&
      [match.player1Id, match.player2Id].includes(bea) &&
      [match.player1Id, match.player2Id].includes(chris),
  )!;
  expect(replay).toMatchObject({ status: 'ready', winnerId: null });
  expect(replay.id).not.toBe(original.id);

  const context = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  try {
    const phone = await context.newPage();
    await phone.goto(`/play/${planId}#event-results`);
    const history = phone.getByRole('region', { name: 'Played before a finals replay' });
    for (const name of originalNames) await expect(history).toContainText(name);
    await expect(history).toContainText('The replay determines who advances.');
    await expect(history.getByRole('button')).toHaveCount(0);
    await phone.screenshot({ path: testInfo.outputPath('replay-player-history.png') });
    await report(replay, bea);
    for (;;) {
      const next = (await snapshot()).matches.find((match) => match.status === 'ready');
      if (!next) break;
      await report(next, next.player1Id!);
    }
    await mutate(page.request, 'eventOps.native.finalize', { planId });
    let resultsSlug: string | null = null;
    await expect
      .poll(
        async () => {
          resultsSlug = (await snapshot()).plan.resultsSlug;
          return resultsSlug;
        },
        { message: 'Wait for the finalized replay archive to publish' },
      )
      .toBeTruthy();
    await phone.goto(`/tournaments/${resultsSlug}`);
    const published = phone.getByRole('row').filter({ hasText: 'Superseded advancement' });
    await expect(published).toHaveCount(1);
    for (const name of originalNames) await expect(published).toContainText(name);
    await expect(
      published.getByRole('cell', {
        name: original.player1Id === alice ? '2-1' : '1-2',
        exact: true,
      }),
    ).toBeVisible();
    await published.scrollIntoViewIfNeeded();
    await phone.screenshot({ path: testInfo.outputPath('replay-published-tournament.png') });
  } finally {
    await context.close();
  }
});
