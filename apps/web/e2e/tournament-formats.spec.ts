import { expect, test, type APIRequestContext } from '@playwright/test';
import { chooseOption } from '../test-support/controls';

async function query<T>(request: APIRequestContext, name: string, input?: object): Promise<T> {
  const response = await request.get(`/api/trpc/${name}`, {
    params: input ? { input: JSON.stringify(input) } : {},
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).result.data as T;
}
async function mutate<T>(request: APIRequestContext, name: string, data: object): Promise<T> {
  const response = await request.post(`/api/trpc/${name}`, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).result.data as T;
}
type Match = {
  id: string;
  revision: number;
  status: string;
  bracketLane?: string;
  outcome: string | null;
  player1Name: string;
  player2Name: string;
};
type Snapshot = {
  matches: Match[];
  poolSchedules: { division: string; poolIndex: number }[];
  poolRounds: { rounds: { matchIds: string[] }[] }[];
};
async function scoreReady(request: APIRequestContext, planId: string, reset: boolean) {
  for (let i = 0; i < 100; i++) {
    const ready = (await query<Snapshot>(request, 'eventOps.snapshot', { planId })).matches.filter(
      (m) => m.status === 'ready',
    );
    if (!ready.length) return;
    for (const m of ready) {
      const upset = reset && m.bracketLane === 'final';
      await mutate(request, 'eventOps.reportScore', {
        matchId: m.id,
        expectedRevision: m.revision,
        requestId: crypto.randomUUID(),
        score1: upset ? 0 : 2,
        score2: upset ? 2 : 0,
        outcome: 'played',
      });
    }
  }
  throw new Error('Tournament did not finish.');
}

for (const [structure, played] of [
  ['single_elimination', 4],
  ['double_elimination', 9],
  ['round_robin_finals', 22],
] as const)
  test(`configures ${structure}, completes its draw and publishes public standings`, async ({
    page,
  }) => {
    test.setTimeout(180_000);
    await page.request.post('/api/auth/sign-in/email', {
      data: { email: 'admin@smashclub.dev', password: 'devpassword123' },
    });
    const entrants = (
      await query<{ id: string; canonicalName: string; status: string }[]>(
        page.request,
        'admin.players',
      )
    )
      .filter((p) => p.status === 'active')
      .slice(0, 5);
    const name = `Browser ${structure}`;
    const { planId } = await mutate<{ planId: string }>(
      page.request,
      'admin.eventPlanner.createPlan',
      {
        name,
        eventDate: '2026-10-22T18:30:00Z',
        structure: 'round_robin',
        rows: entrants.map((p, i) => ({
          lineNumber: i + 1,
          rawInput: p.canonicalName,
          cleanedName: p.canonicalName,
          playerId: p.id,
          companyId: null,
          resolutionMethod: 'manual',
        })),
      },
    );
    await page.goto(`/admin/event-planner?plan=${planId}`);
    await page.getByRole('button', { name: 'Draft settings', exact: true }).click();
    await chooseOption(
      page.getByRole('combobox', { name: 'Tournament structure', exact: true }),
      structure,
    );
    await expect
      .poll(
        async () =>
          (
            await query<{ plan: { structure: string } }>(page.request, 'admin.eventPlanner.plan', {
              planId,
            })
          ).plan.structure,
      )
      .toBe(structure);
    if (structure === 'round_robin_finals') {
      await page.getByRole('spinbutton', { name: 'Playoff entrants', exact: true }).fill('3');
      await expect
        .poll(
          async () =>
            (
              await query<{ plan: { structureOptions: { playoffSize: number } } }>(
                page.request,
                'admin.eventPlanner.plan',
                { planId },
              )
            ).plan.structureOptions.playoffSize,
        )
        .toBe(3);
      await page
        .getByRole('spinbutton', { name: 'Round-robin meetings per pairing', exact: true })
        .fill('2');
      await expect
        .poll(
          async () =>
            (
              await query<{
                plan: { structureOptions: { roundRobinMeetings: number; playoffSize: number } };
              }>(page.request, 'admin.eventPlanner.plan', { planId })
            ).plan.structureOptions,
        )
        .toEqual({ roundRobinMeetings: 2, playoffSize: 3 });
    }
    await page.getByRole('button', { name: 'Freeze roster', exact: true }).click();
    const generated = page.waitForResponse(
      (response) =>
        response.url().includes('admin.eventPlanner.generatePools') &&
        response.request().method() === 'POST',
    );
    await page
      .getByRole('button', {
        name: structure === 'round_robin_finals' ? 'Generate pools' : 'Generate draw',
        exact: true,
      })
      .click();
    expect((await generated).ok()).toBe(true);
    await mutate(page.request, 'eventOps.softLockPools', { planId, confirm: true });
    await mutate(page.request, 'eventOps.settings', {
      planId,
      published: true,
      playerReports: true,
    });
    if (structure === 'round_robin_finals') {
      const snapshot = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
      expect(snapshot.poolRounds).toHaveLength(1);
      expect(snapshot.poolRounds[0]!.rounds).toHaveLength(10);
      expect(snapshot.poolRounds[0]!.rounds.flatMap(({ matchIds }) => matchIds)).toHaveLength(20);
      const [first] = snapshot.matches;
      await page.goto(`/play/${planId}?pool=upper%3A0#what-next`);
      const schedule = page.locator('.pool-flow-rounds');
      await expect(
        schedule.getByText('Draw format · 2 meetings per pairing', { exact: true }),
      ).toBeVisible();
      await schedule.getByRole('button', { name: /10 rounds/ }).press('Enter');
      await expect(schedule.getByRole('heading', { name: /^Round \d+$/ })).toHaveCount(10);
      await expect(
        schedule
          .getByRole('listitem')
          .filter({ hasText: first!.player1Name })
          .filter({ hasText: first!.player2Name }),
      ).toHaveCount(2);
    }
    await scoreReady(page.request, planId, structure === 'double_elimination');
    if (structure === 'round_robin_finals') {
      const view = await query<{
        divisions: {
          division: string;
          pools: {
            poolIndex: number;
            members: { playerId: string }[];
            matchRevisions: { id: string; revision: number }[];
            placementRevision: string;
          }[];
        }[];
      }>(page.request, 'admin.eventPlanner.plan', { planId });
      for (const division of view.divisions)
        await mutate(page.request, 'admin.eventPlanner.savePoolPlacements', {
          planId,
          division: division.division,
          pools: division.pools.map((p) => ({
            poolIndex: p.poolIndex,
            playerIdsInOrder: p.members.map((m) => m.playerId),
            expectedMatchRevisions: p.matchRevisions,
            expectedPlacementRevision: p.placementRevision,
          })),
        });
      const preview = await query<{ revisionToken: string }>(
        page.request,
        'eventOps.native.preview',
        { planId },
      );
      await mutate(page.request, 'eventOps.native.generate', {
        planId,
        revisionToken: preview.revisionToken,
      });
      await scoreReady(page.request, planId, false);
    }
    const final = await query<Snapshot>(page.request, 'eventOps.snapshot', { planId });
    expect(final.matches.filter((m) => m.outcome === 'played')).toHaveLength(played);
    await page.goto(`/admin/event-operations?plan=${planId}&view=draw`);
    await expect(
      page.getByRole('heading', {
        name:
          structure === 'round_robin_finals' ? 'Championship and consolation' : 'Knockout results',
        exact: true,
      }),
    ).toBeVisible();
    const finalize = page.getByRole('button', { name: 'Finalize native results', exact: true });
    await expect(finalize).toHaveAccessibleDescription(
      'Results are ready to publish. Finalizing ends live scoring.',
    );
    if (structure === 'double_elimination')
      expect(final.matches.find((match) => match.bracketLane === 'reset')).toMatchObject({
        status: 'complete',
        outcome: 'played',
      });
    await finalize.click();
    const finalized = page.waitForResponse(
      (response) =>
        response.url().includes('eventOps.native.finalize') &&
        response.request().method() === 'POST',
    );
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: 'Confirm', exact: true })
      .click();
    expect((await finalized).ok()).toBe(true);
    await expect(page.getByText('Result revision 1 published.', { exact: false })).toBeVisible();
    const events = await query<{ slug: string; name: string }[]>(
      page.request,
      'public.tournaments',
    );
    const result = events.find((e) => e.name.startsWith(name))!;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/events/${result.slug}`);
    await expect(page.locator('.section > .table-scroll .event-standings tbody tr')).toHaveCount(5);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  });

test('plans and runs a Swiss pipeline with public qualification and named brackets', async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  await page.request.post('/api/auth/sign-in/email', {
    data: { email: 'admin@smashclub.dev', password: 'devpassword123' },
  });
  const entrants = (
    await query<{ id: string; canonicalName: string; status: string }[]>(
      page.request,
      'admin.players',
    )
  )
    .filter((p) => p.status === 'active')
    .slice(0, 9);
  const { planId } = await mutate<{ planId: string }>(
    page.request,
    'admin.eventPlanner.createPlan',
    {
      name: 'Browser Swiss pipeline',
      eventDate: '2026-10-22T18:30:00Z',
      structure: 'round_robin',
      rows: entrants.map((p, i) => ({
        lineNumber: i + 1,
        rawInput: p.canonicalName,
        cleanedName: p.canonicalName,
        playerId: p.id,
        companyId: null,
        resolutionMethod: 'manual',
      })),
    },
  );
  await page.goto('/ui');
  await expect(page.getByText('Foundations', { exact: true }).first()).toBeVisible();
  await page.goto(`/admin/event-planner?plan=${planId}`);
  await page.getByRole('button', { name: 'Draft settings', exact: true }).click();
  await chooseOption(
    page.getByRole('combobox', { name: 'Tournament structure', exact: true }),
    'pipeline',
  );
  const pairing = page.getByRole('combobox', { name: 'Pairing format' });
  const response = page.getByRole('combobox', { name: 'Ladder rating updates' });
  const scheduling = page.getByRole('combobox', { name: 'Ladder round scheduling' });
  const rounds = page.getByRole('spinbutton', { name: 'Qualifying rounds' });
  await expect(pairing).toBeEnabled();
  await chooseOption(pairing, 'ladder');
  await expect(response).toContainText('Same pace for everyone');
  const gap = page.getByRole('combobox', { name: 'Starting gap retained' });
  const step = page.getByRole('combobox', { name: 'Rating step' });
  await expect(gap).toContainText('50%');
  await expect(step).toContainText('150');
  await chooseOption(gap, '75');
  await chooseOption(step, '100');
  await chooseOption(response, 'history');
  await expect(step).toHaveCount(0);
  await expect(response).toContainText('Faster for unrated players');
  await response.press('Enter');
  await expect(page.getByRole('option', { name: 'Faster for unrated players' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('option', { name: 'Same pace for everyone' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(response).toContainText('Same pace for everyone');
  await expect(response).toHaveAccessibleDescription(
    'Everyone uses the same update rate for played sets.',
  );
  await expect(scheduling).toContainText('Finish each round together');
  await chooseOption(scheduling, 'rolling');
  await expect(scheduling).toContainText('Let rounds overlap');
  await rounds.fill('4');
  const qualification = async () =>
    (
      await query<{ plan: { structureOptions: { pipeline: { qualification: object } } } }>(
        page.request,
        'admin.eventPlanner.plan',
        { planId },
      )
    ).plan.structureOptions.pipeline.qualification;
  await expect.poll(qualification).toEqual({
    kind: 'ladder',
    rounds: 4,
    ratingResponse: 'flat',
    startingGapPercent: 75,
    ratingStep: 100,
    roundScheduling: 'rolling',
  });
  await page.reload();
  await page.getByRole('button', { name: 'Draft settings', exact: true }).click();
  await expect(response).toContainText('Same pace for everyone');
  await expect(scheduling).toContainText('Let rounds overlap');
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    for (const theme of ['dark', 'light']) {
      await page
        .locator('html')
        .evaluate((html, value) => html.setAttribute('data-theme', value), theme);
      await response
        .locator('../..')
        .screenshot({ path: info.outputPath(`ladder-rating-${width}-${theme}.png`) });
    }
  }
  await rounds.fill('3');
  await expect.poll(qualification).toEqual({
    kind: 'ladder',
    rounds: 3,
    ratingResponse: 'flat',
    startingGapPercent: 75,
    ratingStep: 100,
    roundScheduling: 'rolling',
  });
  await chooseOption(pairing, 'swiss');
  await expect(response).toHaveCount(0);
  await expect(scheduling).toHaveCount(0);
  await expect(rounds).toHaveValue('3');
  await page.getByRole('spinbutton', { name: 'Bracket 1 entrants' }).fill('4');
  await expect
    .poll(
      async () =>
        (
          await query<{
            plan: { structureOptions: { pipeline: { finals: { entrants: number }[] } } };
          }>(page.request, 'admin.eventPlanner.plan', { planId })
        ).plan.structureOptions.pipeline.finals[0]!.entrants,
    )
    .toBe(4);
  await page.setViewportSize({ width: 390, height: 900 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  for (const theme of ['dark', 'light']) {
    await page
      .locator('html')
      .evaluate((html, value) => html.setAttribute('data-theme', value), theme);
    const finals = page.getByRole('heading', { name: 'Finals', exact: true });
    await finals.scrollIntoViewIfNeeded();
    await page
      .getByRole('region', { name: 'Tournament format' })
      .screenshot({ path: info.outputPath(`pipeline-planner-${theme}.png`) });
  }
  await mutate(page.request, 'admin.eventPlanner.freezeRoster', { planId });
  await mutate(page.request, 'admin.eventPlanner.generatePools', { planId });
  await mutate(page.request, 'eventOps.softLockPools', { planId, confirm: true });
  await mutate(page.request, 'eventOps.settings', { planId, published: true, playerReports: true });
  await page.goto(`/play/${planId}#event-pools`);
  await page.getByRole('heading', { name: 'Qualification standings' }).waitFor();
  await expect(page.getByText('Round 1 of 3')).toBeVisible();
  await expect(page.getByText(/Round bye ·/)).toBeVisible();
  await scoreReady(page.request, planId, false);
  const preview = await query<{ revisionToken: string }>(page.request, 'eventOps.native.preview', {
    planId,
  });
  await mutate(page.request, 'eventOps.native.generate', {
    planId,
    revisionToken: preview.revisionToken,
  });
  await page.goto(`/admin/event-operations?plan=${planId}&view=draw`);
  await expect(page.getByRole('heading', { name: 'Championship', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Placement', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('shows and saves player division pins only for a split pipeline', async ({ page }, info) => {
  await page.request.post('/api/auth/sign-in/email', {
    data: { email: 'admin@smashclub.dev', password: 'devpassword123' },
  });
  const entrants = (
    await query<{ id: string; canonicalName: string; status: string }[]>(
      page.request,
      'admin.players',
    )
  )
    .filter((p) => p.status === 'active')
    .slice(0, 8);
  const { planId } = await mutate<{ planId: string }>(
    page.request,
    'admin.eventPlanner.createPlan',
    {
      name: 'Browser pipeline division pins',
      eventDate: '2026-10-22T18:30:00Z',
      structure: 'pipeline',
      rows: entrants.map((p, i) => ({
        lineNumber: i + 1,
        rawInput: p.canonicalName,
        cleanedName: p.canonicalName,
        playerId: p.id,
        companyId: null,
        resolutionMethod: 'manual',
      })),
    },
  );
  const url = `/admin/event-planner?plan=${planId}`;
  const readPlan = () =>
    query<{
      entries: {
        cleanedName: string;
        currentScore: number;
        sourceLineNumber: number;
        assignedDivision: string | null;
      }[];
    }>(page.request, 'admin.eventPlanner.plan', { planId });
  const seeded = (await readPlan()).entries.sort(
    (a, b) => b.currentScore - a.currentScore || a.sourceLineNumber - b.sourceLineNumber,
  );
  const lower = seeded[0]!.cleanedName;
  const auto = seeded[1]!.cleanedName;
  const upper = seeded.at(-1)!.cleanedName;
  const roster = page.getByRole('table', { name: 'Roster', exact: true });
  const pin = (name: string) => roster.getByRole('combobox', { name: `Division for ${name}` });
  const row = (name: string) =>
    roster.getByRole('row').filter({ has: page.getByRole('cell', { name, exact: true }) });
  const field = page.getByRole('combobox', { name: 'Field', exact: true });

  await page.goto(url);
  await page.getByRole('button', { name: 'Draft settings', exact: true }).click();
  await expect(field).toContainText('One open field');
  await expect(roster.getByRole('combobox')).toHaveCount(0);

  await chooseOption(field, '2');
  await expect(field).toContainText('Upper and Lower');
  await expect(pin(auto)).toContainText('Auto');
  let releaseSave!: () => void;
  const saving = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  await page.route(
    '**/api/trpc/admin.eventPlanner.updateEntry*',
    async (route) => {
      await saving;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await chooseOption(pin(lower), 'lower');
    await expect(page.getByRole('button', { name: 'Saving roster…', exact: true })).toBeDisabled();
  } finally {
    releaseSave();
  }
  await expect(pin(lower)).toContainText('Lower');
  await chooseOption(pin(upper), 'upper');
  await expect(pin(upper)).toContainText('Upper');

  await chooseOption(field, '1');
  await expect(field).toContainText('One open field');
  await expect(roster.getByRole('combobox')).toHaveCount(0);
  await chooseOption(field, '2');
  await expect(pin(upper)).toContainText('Upper');

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    for (const theme of ['dark', 'light']) {
      await page
        .locator('html')
        .evaluate((html, value) => html.setAttribute('data-theme', value), theme);
      await roster.screenshot({
        path: info.outputPath(`pipeline-roster-${width}-${theme}.png`),
        animations: 'disabled',
      });
    }
  }

  await page.reload();
  await expect(pin(lower)).toContainText('Lower');
  await expect(pin(upper)).toContainText('Upper');
  await page.getByRole('button', { name: 'Freeze roster & split divisions', exact: true }).click();
  await expect
    .poll(async () => {
      const { entries } = await readPlan();
      return [lower, upper, auto].map(
        (name) => entries.find((entry) => entry.cleanedName === name)?.assignedDivision,
      );
    })
    .toEqual(['lower', 'upper', 'upper']);

  await page.getByRole('button', { name: 'Roster', exact: true }).click();
  await expect(row(auto).getByRole('cell', { name: 'Upper', exact: true })).toBeVisible();
  await expect(row(lower).getByRole('cell', { name: 'Lower', exact: true })).toBeVisible();
  await expect(roster.getByRole('combobox')).toHaveCount(0);
});
