import {
  test as base,
  expect,
  type APIRequestContext,
  type APIResponse,
  type Page,
  type Route,
} from '@playwright/test';
import { chooseScore, chooseOption } from '../test-support/controls';
import { rpcProcedures, rpcReadDelivery, rpcResponse, rpcValue } from '../test-support/rpcBatch';

type Match = {
  id: string;
  label: string;
  division: string;
  poolIndex: number;
  player1Name: string;
  player2Name: string;
  player2Id: string;
  status: string;
  revision: number;
  resourceRevision: number;
  score1: number | null;
  score2: number | null;
};
type Overview = {
  plan: { liveOwned: boolean };
  matches: Match[];
  stations: { id: string; name: string }[];
  stationQueues: { stationId: string; nextMatchId: string | null; currentMatchId: string | null }[];
  reports: { id: string; matchId: string; requestId: string; status: string }[];
};
type LiveState = {
  cursor: number;
  audit: { kind: string; sequence: number; command: { matchId?: string } }[];
};
type Night = { planId: string; token: string; overview: Overview };
type ScoreInput = {
  matchId: string;
  requestId: string;
  expectedRevision: number;
  score1: number;
  score2: number;
};

async function signIn(request: APIRequestContext, email = 'admin@smashclub.dev') {
  const response = await request.post('/api/auth/sign-in/email', {
    data: { email, password: 'devpassword123' },
  });
  expect(response.ok(), await response.text()).toBe(true);
}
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
  data: object,
): Promise<T> {
  const response = await request.post(`/api/trpc/${procedure}`, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).result.data as T;
}
const overview = (request: APIRequestContext, night: Night) =>
  query<Overview>(request, 'eventOps.overview', { planId: night.planId });
const history = (request: APIRequestContext, night: Night) =>
  query<LiveState>(request, 'eventOps.live.overview', { planId: night.planId });

async function transportError(response: Pick<APIResponse, 'json'>): Promise<string> {
  const payload = await response.json();
  const message = (Array.isArray(payload) ? payload[0] : payload).error.message;
  expect(typeof message).toBe('string');
  expect(message.length).toBeGreaterThan(0);
  return message;
}

const test = base.extend<{ night: Night }>({
  night: async ({ request }, use, testInfo) => {
    await signIn(request);
    const plans = await query<{ id: string; name: string }[]>(
      request,
      'admin.eventPlanner.plans',
      {},
    );
    const source = plans.find((plan) => plan.name === 'Nemesis · Rehearsal Night');
    expect(source, 'the harness must supply a synthetic roster').toBeTruthy();
    const roster = await query<{
      entries: { playerId: string; playerName: string; companyId?: string | null }[];
    }>(request, 'admin.eventPlanner.plan', { planId: source!.id });
    const { planId } = await mutate<{ planId: string }>(request, 'admin.eventPlanner.createPlan', {
      name: `Transport rehearsal · ${testInfo.title}`,
      bracketMode: 'native',
      eventDate: '2026-10-08T09:00:00.000Z',
      upperTargetSize: 4,
      rows: roster.entries.slice(0, 8).map((entry, index) => ({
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
      await mutate(request, procedure, { planId });
    await mutate(request, 'eventOps.softLockPools', { planId, confirm: true });
    await mutate(request, 'eventOps.settings', { planId, published: true, playerReports: true });
    await mutate(request, 'eventOps.assignTo', { planId, email: 'organiser@smashclub.dev' });
    await mutate(request, 'eventOps.saveStation', { planId, name: 'Stage' });
    await mutate(request, 'eventOps.guests.configure', {
      planId,
      enabled: true,
      showOnOverlay: false,
    });
    const { token } = await mutate<{ token: string }>(request, 'eventOps.guests.invitation', {
      planId,
    });
    const data = await query<Overview>(request, 'eventOps.overview', { planId });
    expect(data.plan.liveOwned, 'these flows must use the merged Act runtime').toBe(true);
    expect(data.matches.every((match) => match.status === 'ready')).toBe(true);
    await use({ planId, token, overview: data });
  },
});

async function openGuest(page: Page, night: Night) {
  await page.goto(`/guest/${night.planId}#token=${encodeURIComponent(night.token)}`);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  await chooseOption(page.getByLabel('Match view', { exact: true }), 'matches');
  await expect(page.locator('article.ops-match').first()).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
}
const guestCard = (page: Page, match: Match) =>
  page.locator('article.ops-match').filter({
    has: page.getByRole('heading', {
      name: `${match.player1Name} vs ${match.player2Name}`,
      exact: true,
    }),
  });
const operatorCard = (page: Page, match: Match) =>
  page
    .locator('article.ops-match:visible')
    .filter({ hasText: match.label })
    .filter({ hasText: match.player1Name })
    .filter({ hasText: match.player2Name });
async function openDesk(page: Page, night: Night, email: string) {
  await signIn(page.request, email);
  await page.goto(`/operate/${night.planId}`);
  await chooseOption(
    page
      .getByRole('tabpanel', { name: 'Run matches' })
      .getByRole('combobox', { name: 'View', exact: true }),
    'all',
  );
}
async function editFinal(page: Page, match: Match, first: number, second: number) {
  const card = operatorCard(page, match);
  await card.getByRole('button', { name: 'Finish match', exact: true }).click();
  await card.getByRole('spinbutton').nth(0).fill(String(first));
  await card.getByRole('spinbutton').nth(1).fill(String(second));
  return card;
}
function hasProcedure(url: string, procedure: string) {
  return rpcProcedures(url).includes(procedure);
}
function batchInput<T>(route: Route, procedure: string): T {
  return rpcValue<T>(route.request().url(), route.request().postDataJSON(), procedure);
}

/** Delay background read delivery so polling cannot conceal a transport retry bug. */
async function delaySnapshots(page: Page, privateProcedure = 'eventOps.guests.matches') {
  const procedures = ['eventOps.snapshot', privateProcedure];
  const delivery = rpcReadDelivery(procedures);
  const fulfill = async (route: Route, response: APIResponse) => {
    await route.fulfill({
      response,
      json: delivery.deliver(route.request().url(), await response.json()),
    });
  };
  const matchesRead = (url: URL) =>
    procedures.some((procedure) => hasProcedure(url.href, procedure));
  await page.route(matchesRead, async (route) => fulfill(route, await route.fetch()));
  return {
    async delay() {
      await expect.poll(() => delivery.size).toBe(2);
      delivery.delay();
    },
    async resume() {
      // Let the browser deliver fresh polls directly. Keeping route.fetch()
      // active across reloads and teardown can race an already cancelled read.
      // Leave the separate score interceptor in place to catch extra writes.
      delivery.resume();
      await page.unroute(matchesRead);
    },
    fulfill,
  };
}

for (const automatic of [false, true]) {
  test(`guest retries a committed ${automatic ? 'legacy automatic event' : 'default event'} after its acknowledgement is lost`, async ({
    page,
    request,
    night,
  }) => {
    if (automatic)
      await mutate(request, 'eventOps.settings', {
        planId: night.planId,
        published: true,
        playerReports: true,
        scoreReportingMode: 'approve_unless_disputed',
      });
    const reads = await delaySnapshots(page);
    await openGuest(page, night);
    await reads.delay();
    const match = night.overview.matches[0]!;
    const before = await history(request, night);
    const attempts: ScoreInput[] = [];
    const replies: unknown[] = [];
    const procedure = 'eventOps.guests.submit';
    await page.route(
      (url) => hasProcedure(url.href, procedure),
      async (route) => {
        attempts.push(batchInput<ScoreInput>(route, procedure));
        const response = await route.fetch(); // The real mutation commits before delivery is cut.
        expect(response.ok(), await response.text()).toBe(true);
        replies.push(rpcValue(route.request().url(), await response.json(), procedure));
        if (attempts.length === 1) await route.abort('connectionreset');
        else await reads.fulfill(route, response);
      },
    );
    const card = guestCard(page, match);
    await chooseScore(card, 0, '2–1');
    const submit = card.getByRole('button', {
      name: 'Confirm result',
      exact: true,
    });
    await submit.click();
    await expect(card.getByRole('alert')).toContainText(/fetch|network|connection/i);
    await expect(submit).toBeEnabled();
    const committed = await overview(request, night);
    expect(committed.reports.filter((report) => report.matchId === match.id)).toHaveLength(1);
    expect(committed.matches.find((item) => item.id === match.id)).toMatchObject({
      status: 'complete',
      revision: match.revision + 1,
      score1: 2,
      score2: 1,
    });
    await submit.click();
    await expect.poll(() => attempts.length).toBe(2);
    await expect.poll(() => replies.length).toBe(2);
    await expect(submit).toHaveCount(0);
    await expect(card.getByRole('alert')).toHaveCount(0);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]).toEqual(attempts[0]);
    expect(attempts[0]).toMatchObject({
      matchId: match.id,
      expectedRevision: match.revision,
      score1: 2,
      score2: 1,
    });
    expect(attempts[0]!.requestId).toBeTruthy();
    expect(replies[1]).toEqual(replies[0]);
    const after = await history(request, night);
    expect(after.cursor).toBe(before.cursor + 1);
    expect(
      after.audit.filter((entry) => entry.kind === 'score' && entry.command.matchId === match.id),
    ).toHaveLength(1);
    expect(await overview(request, night)).toEqual(committed);
    await reads.resume();
    await expect(card).toContainText('Confirmed result: 2 – 1');
    await page.reload();
    await page.getByRole('tab', { name: 'Matches', exact: true }).click();
    await expect(guestCard(page, match)).toContainText('Confirmed result: 2 – 1');
    expect(
      (await overview(request, night)).reports.filter((report) => report.matchId === match.id),
    ).toHaveLength(1);
    await page.unrouteAll({ behavior: 'wait' });
  });
}

test('a signed-in score retry recovers its private receipt when the server response is lost', async ({
  page,
  browser,
  request,
  night,
}) => {
  const match = night.overview.matches[0]!;
  const reads = await delaySnapshots(page, 'eventOps.myReports');
  await signIn(page.request, 'player@smashclub.dev');
  const path = `/play/${night.planId}?match=${match.id}`;
  await page.goto(path);
  await reads.delay();

  const attempts: ScoreInput[] = [];
  const procedure = 'eventOps.reportScore';
  await page.route(
    (url) => hasProcedure(url.href, procedure),
    async (route) => {
      attempts.push(batchInput<ScoreInput>(route, procedure));
      if (attempts.length === 2) {
        const response = await route.fetch();
        expect(response.ok(), await response.text()).toBe(true);
      }
      await route.abort('connectionreset');
    },
  );
  const card = guestCard(page, match);
  const submit = card.getByRole('button', { name: 'Confirm result' });
  await chooseScore(card, 0, '2–1');
  await submit.click();
  await expect(card.getByRole('alert')).toContainText(/fetch|network|connection/i);
  await expect(submit).toBeEnabled();
  expect((await overview(request, night)).reports).toHaveLength(0);

  // The previous alert has identical text. Wait for the retry's own
  // lost response before reading the score committed by route.fetch().
  const retryLost = page.waitForEvent('requestfailed', (request) =>
    hasProcedure(request.url(), procedure),
  );
  await submit.click();
  await retryLost;
  await expect(card.getByRole('alert')).toContainText(/fetch|network|connection/i);
  const committed = (await overview(request, night)).reports;
  expect(committed).toHaveLength(1);
  expect(attempts).toHaveLength(2);
  expect(attempts[1]).toEqual(attempts[0]);
  expect(committed[0]).toMatchObject({
    matchId: match.id,
    requestId: attempts[0]!.requestId,
    status: 'approved',
  });

  await reads.resume();
  await expect(card.getByRole('status')).toHaveText('Your report: 2 – 1 · Confirmed result');
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(submit).toHaveCount(0);
  expect(attempts).toHaveLength(2);

  const publicPage = await browser.newPage();
  try {
    await publicPage.goto(new URL(path, page.url()).href);
    const publicCard = guestCard(publicPage, match);
    await publicPage.getByRole('tab', { name: 'Matches', exact: true }).click();
    await chooseOption(publicPage.getByLabel('Match view', { exact: true }), 'results');
    await expect(publicCard).toBeVisible();
    await expect(publicCard).toContainText('Confirmed result: 2 – 1');
    await expect(publicPage.getByText('Your report:', { exact: false })).toHaveCount(0);
  } finally {
    await publicPage.close();
  }
  await expect(card.getByText('Your report: 2 – 1 · Confirmed result')).toBeVisible();
  expect((await overview(request, night)).reports).toHaveLength(1);
  await page.unrouteAll({ behavior: 'wait' });
});

for (const actor of ['guest', 'player']) {
  test(`${actor} preserves an unsent score across offline polling and a station dispatch`, async ({
    page,
    context,
    request,
    night,
  }) => {
    if (actor === 'guest') await openGuest(page, night);
    else {
      await signIn(page.request, 'player@smashclub.dev');
      await page.goto(`/play/${night.planId}`);
      await page.getByRole('tab', { name: 'Matches', exact: true }).click();
      await chooseOption(page.getByLabel('Match view', { exact: true }), 'matches');
    }
    const submitName = 'Confirm result';
    const match = night.overview.matches[0]!;
    const card = guestCard(page, match);
    await chooseScore(card, 0, '2–1');
    await context.setOffline(true);
    try {
      await expect(
        page.getByRole('alert').filter({ hasText: 'Live updates interrupted' }),
      ).toBeVisible();
      await expect(card.getByRole('button', { name: submitName })).toHaveCount(0);
      await mutate(request, 'eventOps.updateMatch', {
        matchId: match.id,
        expectedRevision: match.revision,
        status: 'playing',
        stationId: night.overview.stations[0]!.id,
      });
    } finally {
      await context.setOffline(false);
    }
    await expect(
      page.getByRole('alert').filter({ hasText: 'Live updates interrupted' }),
    ).toHaveCount(0);
    await expect(card).toContainText('Stage');
    await expect(card.getByRole('button', { name: '2–1', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect((await overview(request, night)).reports).toHaveLength(0);
    await card.getByRole('button', { name: submitName }).click();
    await expect(card.getByRole('status')).toHaveText('Your report: 2 – 1 · Confirmed result');
    const after = await overview(request, night);
    expect(after.reports).toHaveLength(1);
    expect(after.matches.find((item) => item.id === match.id)).toMatchObject({
      status: 'complete',
      revision: match.revision + 1,
    });
  });
}

test('reconnected TO retains its draft but must reopen after another TO records the result', async ({
  page,
  context,
  request,
  night,
}) => {
  await openDesk(page, night, 'organiser@smashclub.dev');
  const match = night.overview.matches[0]!;
  const card = await editFinal(page, match, 2, 1);
  await context.setOffline(true);
  try {
    await expect(
      page.getByRole('alert').filter({ hasText: 'Live updates interrupted' }),
    ).toBeVisible();
    await expect(card.getByRole('button', { name: 'Confirm result', exact: true })).toBeDisabled();
    await mutate(request, 'eventOps.reportScore', {
      matchId: match.id,
      expectedRevision: match.revision,
      requestId: 'other-to-offline-result',
      score1: 0,
      score2: 2,
      outcome: 'played',
    });
  } finally {
    await context.setOffline(false);
  }
  await expect(card.getByRole('alert')).toContainText('Another TO updated this match');
  await expect(card.getByRole('spinbutton').nth(0)).toHaveValue('2');
  await expect(card.getByRole('spinbutton').nth(1)).toHaveValue('1');
  await expect(card.getByRole('button', { name: 'Confirm result', exact: true })).toBeDisabled();
  expect((await overview(request, night)).reports).toHaveLength(1);
  await card.getByRole('button', { name: 'Cancel', exact: true }).click();
  await card.getByRole('button', { name: 'Correct score', exact: true }).click();
  await expect(card.getByRole('spinbutton').nth(0)).toHaveValue('0');
  await expect(card.getByRole('spinbutton').nth(1)).toHaveValue('2');
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Confirm result', exact: true })).toBeEnabled();
});

test('signed-out progress follows the assigned organiser’s finals draw', async ({
  browser,
  baseURL,
  page,
  request,
  night,
}, testInfo) => {
  test.setTimeout(180_000);
  const { planId } = night;
  await signIn(page.request, 'organiser@smashclub.dev');
  const source = await query<{
    divisions: {
      division: string;
      pools: {
        poolIndex: number;
        members: { playerId: string }[];
      }[];
    }[];
  }>(request, 'admin.eventPlanner.plan', { planId });
  const poolOrder = (division: string, poolIndex: number) =>
    source.divisions
      .find((item) => item.division === division)!
      .pools.find((pool) => pool.poolIndex === poolIndex)!
      .members.map((member) => member.playerId);
  const initial = await query<{
    matches: (Match & { stage: string; player1Id: string; player2Id: string })[];
  }>(page.request, 'eventOps.snapshot', { planId });
  expect(initial.matches).toHaveLength(12);
  for (const match of initial.matches) {
    expect(match.stage).toBe('group');
    const order = poolOrder(match.division, match.poolIndex);
    const firstWins = order.indexOf(match.player1Id) < order.indexOf(match.player2Id);
    await mutate(page.request, 'eventOps.reportScore', {
      matchId: match.id,
      expectedRevision: match.revision,
      requestId: `progress-pool-${match.id}`,
      score1: firstWins ? 2 : 0,
      score2: firstWins ? 0 : 2,
      outcome: 'played',
    });
  }
  await page.goto(`/operate/${planId}`);
  await page.getByRole('tab', { name: 'Standings / draw', exact: true }).click();
  const preview = page.getByRole('button', { name: 'Preview finals', exact: true });
  const create = page.getByRole('button', { name: 'Create ready finals', exact: true });
  await preview.click();
  await expect(create).toBeEnabled();

  const visitor = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
  try {
    const board = await visitor.newPage();
    const snapshot = () =>
      query<{
        matches: { stage: string; status: string }[];
        nativeBrackets: { id: string }[];
        pendingFinals: { division: string }[];
      }>(board.request, 'eventOps.snapshot', { planId });
    const before = await snapshot();
    expect(before.matches).toHaveLength(12);
    expect(
      before.matches.every(({ stage, status }) => stage === 'group' && status === 'complete'),
    ).toBe(true);
    expect(before.nativeBrackets).toHaveLength(0);
    expect(before.pendingFinals).toHaveLength(4);
    await board.goto(`/play/${planId}`);
    const progress = board.getByRole('complementary', { name: /^(Pool|Event) progress$/ });
    await expect(progress).toBeVisible();
    await board.evaluate(() => document.fonts.ready);
    await testInfo.attach('before-finals-phone', {
      body: await board.screenshot(),
      contentType: 'image/png',
    });
    await expect(progress).toContainText('Pool progress · 12 / 12 sets complete');
    const poolProgress = progress.getByRole('progressbar', { name: 'Pool sets completed' });
    await expect(poolProgress).toHaveAttribute('value', '12');
    await expect(poolProgress).toHaveAttribute('max', '12');
    await expect(poolProgress).toHaveAccessibleDescription('The finals draw is pending.');

    await create.click();
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Confirm', exact: true })
      .click();
    await expect(page.getByText('Ready finals created', { exact: false })).toBeVisible();
    const published = await snapshot();
    expect(published.nativeBrackets).toHaveLength(4);
    expect(published.pendingFinals).toHaveLength(0);
    expect(published.matches.filter(({ stage }) => stage !== 'group')).toHaveLength(4);
    await expect(progress).toHaveText('Event progress · 12 / 16 sets complete');
    const eventBar = progress.getByRole('progressbar', { name: 'Sets completed', exact: true });
    await expect(eventBar).toHaveAttribute('value', '12');
    await expect(eventBar).toHaveAttribute('max', '16');
    await expect(poolProgress).toHaveCount(0);
    await testInfo.attach('after-finals-phone', {
      body: await board.screenshot(),
      contentType: 'image/png',
    });
  } finally {
    await visitor.close();
  }
});

test('live board and OBS recover a result missed while disconnected without a reload', async ({
  browser,
  baseURL,
  request,
  night,
}) => {
  const screens = await browser.newContext({ baseURL });
  try {
    const board = await screens.newPage();
    const overlay = await screens.newPage();
    await board.goto(`/live/${night.planId}`);
    await overlay.goto(`/overlay/${night.planId}?presentation=gameplay`);
    for (const page of [board, overlay])
      await expect(page.getByRole('progressbar', { name: 'Sets completed' })).toHaveAttribute(
        'value',
        '0',
      );
    await screens.setOffline(true);
    await expect(board.locator('.event-connection')).toContainText(/interrupted/i);
    await expect(overlay.locator('.broadcast-offline')).toBeVisible();
    const match = night.overview.matches[0]!;
    await mutate(request, 'eventOps.reportScore', {
      matchId: match.id,
      expectedRevision: match.revision,
      requestId: 'missed-board-result',
      score1: 2,
      score2: 0,
      outcome: 'played',
    });
    for (const page of [board, overlay])
      await expect(page.getByRole('progressbar', { name: 'Sets completed' })).toHaveAttribute(
        'value',
        '0',
      );
    await screens.setOffline(false);
    for (const page of [board, overlay])
      await expect(page.getByRole('progressbar', { name: 'Sets completed' })).toHaveAttribute(
        'value',
        '1',
      );
    await expect(board.locator('.event-connection')).toHaveCount(0);
    await expect(overlay.locator('.broadcast-offline')).toHaveCount(0);
    await board.getByRole('tab', { name: 'Results', exact: true }).click();
    const result = board
      .locator('.event-recent article.event-match')
      .filter({ hasText: match.player1Name })
      .filter({ hasText: match.player2Name });
    await expect(result.locator('.event-contender strong')).toHaveText(['2', '0']);
    expect((await overview(request, night)).reports).toHaveLength(1);
  } finally {
    await screens.close();
  }
});

/** Both UI mutations reach the transport before either is allowed to commit. */
async function simultaneous<T>(
  pages: Page[],
  procedure: string,
  click: (page: Page) => Promise<void>,
) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const inputs: T[] = [];
  for (const page of pages)
    await page.route(
      (url) => hasProcedure(url.href, procedure),
      async (route) => {
        inputs.push(batchInput<T>(route, procedure));
        await gate;
        await route.continue();
      },
    );
  const responses = pages.map((page) =>
    page.waitForResponse((response) => hasProcedure(response.url(), procedure)),
  );
  try {
    await Promise.all(pages.map(click));
    await expect.poll(() => inputs.length).toBe(2);
    release();
    return {
      inputs,
      responses: await Promise.all(
        responses.map(async (response) => rpcResponse(await response, procedure)),
      ),
    };
  } finally {
    release();
  }
}

test('two TO score forms race: one result commits and the other explains the conflict', async ({
  browser,
  baseURL,
  request,
  night,
}) => {
  const contexts = await Promise.all([
    browser.newContext({ baseURL }),
    browser.newContext({ baseURL }),
  ]);
  try {
    const pages = await Promise.all(contexts.map((context) => context.newPage()));
    const match = night.overview.matches[0]!;
    await openDesk(pages[0]!, night, 'admin@smashclub.dev');
    await openDesk(pages[1]!, night, 'organiser@smashclub.dev');
    await editFinal(pages[0]!, match, 2, 1);
    await editFinal(pages[1]!, match, 0, 2);
    const before = await history(request, night);
    const { inputs, responses } = await simultaneous<ScoreInput>(
      pages,
      'eventOps.reportScore',
      async (page) => {
        await operatorCard(page, match)
          .getByRole('button', { name: 'Confirm result', exact: true })
          .click();
      },
    );
    expect(responses.map((response) => response.status()).sort()).toEqual([200, 409]);
    expect(
      inputs.every(
        (input) => input.expectedRevision === match.revision && input.matchId === match.id,
      ),
    ).toBe(true);
    expect(new Set(inputs.map((input) => input.requestId)).size).toBe(2);
    const winner = responses.findIndex((response) => response.status() === 200);
    const loser = pages[1 - winner]!;
    await expect(
      loser
        .getByRole('alert')
        .filter({ hasText: await transportError(responses[1 - winner]!) })
        .first(),
    ).toBeVisible();
    await expect(
      operatorCard(loser, match).getByRole('button', { name: 'Confirm result', exact: true }),
    ).toBeDisabled();
    const after = await overview(request, night);
    expect(after.matches.find((item) => item.id === match.id)).toMatchObject({
      status: 'complete',
      revision: match.revision + 1,
      score1: winner === 0 ? 2 : 0,
      score2: winner === 0 ? 1 : 2,
    });
    expect(after.reports).toHaveLength(1);
    expect(after.reports[0]!.requestId).toBe(
      inputs.find((input) => input.score1 === (winner === 0 ? 2 : 0))!.requestId,
    );
    expect((await history(request, night)).cursor).toBe(before.cursor + 1);
    for (const page of pages)
      await expect(operatorCard(page, match).locator('.ops-contestant b')).toHaveText(
        winner === 0 ? ['2', '1'] : ['0', '2'],
      );
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test('two guest station starts race without double-booking or starting the next pairing', async ({
  browser,
  baseURL,
  request,
  night,
}) => {
  const station = night.overview.stations[0]!;
  const first = night.overview.matches[0]!;
  await mutate(request, 'eventOps.configurePool', {
    planId: night.planId,
    division: first.division,
    poolIndex: first.poolIndex,
    active: true,
    selfRun: true,
    autoAcceptScores: true,
    stationIds: [station.id],
    expectedRevision: 0,
  });
  const configured = await overview(request, night);
  const next = configured.stationQueues.find(
    (queue) => queue.stationId === station.id,
  )!.nextMatchId;
  expect(next).toBeTruthy();
  const contexts = await Promise.all([
    browser.newContext({ baseURL }),
    browser.newContext({ baseURL }),
  ]);
  try {
    const pages = await Promise.all(contexts.map((context) => context.newPage()));
    for (const page of pages) {
      await openGuest(page, night);
      await page.getByRole('tab', { name: 'Pools', exact: true }).click();
    }
    const queue = (page: Page) =>
      page
        .locator('article.pool-flow-station')
        .filter({ has: page.getByRole('heading', { name: station.name, exact: true }) });
    const before = await history(request, night);
    const { inputs, responses } = await simultaneous<{ matchId: string; expectedRevision: number }>(
      pages,
      'eventOps.guests.startPoolMatch',
      async (page) => {
        await queue(page)
          .getByRole('button', { name: 'We’re here — start match', exact: true })
          .click();
      },
    );
    expect(inputs.every((input) => input.matchId === next)).toBe(true);
    expect(responses.map((response) => response.status()).sort()).toEqual([200, 409]);
    const loserIndex = responses.findIndex((response) => response.status() === 409);
    const loser = pages[loserIndex]!;
    await expect(
      loser
        .getByRole('alert')
        .filter({ hasText: await transportError(responses[loserIndex]!) })
        .first(),
    ).toBeVisible();
    const after = await overview(request, night);
    expect(
      after.matches.filter((match) => match.status === 'playing').map((match) => match.id),
    ).toEqual([next]);
    expect(
      after.stationQueues.find((queue) => queue.stationId === station.id)!.currentMatchId,
    ).toBe(next);
    expect(after.reports).toHaveLength(0);
    const final = await history(request, night);
    expect(final.cursor).toBe(before.cursor + 1);
    expect(
      final.audit.filter((entry) => entry.kind === 'dispatch' && entry.command.matchId === next),
    ).toHaveLength(1);
    for (const page of pages) {
      await expect(queue(page).locator('header')).toContainText('Playing now');
      await expect(
        queue(page).getByRole('button', { name: 'We’re here — start match', exact: true }),
      ).toHaveCount(0);
    }
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});

test('phone ticket reports a called pool match and keeps its result after a reload', async ({
  page,
  request,
  night,
}) => {
  const match = night.overview.matches[0]!;
  await mutate(request, 'eventOps.updateMatch', {
    matchId: match.id,
    expectedRevision: match.revision,
    status: 'playing',
    stationId: night.overview.stations[0]!.id,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page.request, 'player@smashclub.dev');
  await page.goto(`/play/${night.planId}`);
  const ticket = page.getByRole('region', { name: 'Your next match' });
  const search = ticket.getByRole('combobox', { name: 'Find your matches' });
  await search.fill(match.player2Name);
  await expect(page.getByRole('option').first()).toContainText(match.player2Name);
  await search.press('Enter');
  const current = ticket.getByRole('region', { name: 'Your progress' });
  await expect(current).toContainText(match.player1Name);
  await expect(current).toContainText('Playing now');
  await current.getByRole('button', { name: 'Report score' }).click();
  await chooseScore(current, 1, '2–1');
  await current.getByRole('button', { name: 'Submit result' }).click();
  await expect(ticket).toContainText(
    `Result confirmed: ${match.player1Name} 1–2 ${match.player2Name}`,
  );
  await page.reload();
  await expect(search).toHaveAttribute('data-value', match.player2Id);
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  await expect(guestCard(page, match)).toContainText('Your report: 1 – 2 · Confirmed result');
  const recorded = await overview(request, night);
  expect(recorded.reports).toHaveLength(1);
  expect(recorded.matches.find((item) => item.id === match.id)).toMatchObject({
    status: 'complete',
    score1: 1,
    score2: 2,
  });
});
