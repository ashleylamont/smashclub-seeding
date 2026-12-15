import { expect, test, type APIRequestContext } from '@playwright/test';
import type { PublicEventSnapshot } from '../src/lib/usePlayerEventHub';
import { chooseOption } from '../test-support/controls';

async function query<T>(request: APIRequestContext, name: string, input?: object): Promise<T> {
  const response = await request.get(`/api/trpc/${name}`, {
    params: input ? { input: JSON.stringify(input) } : {},
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).result.data as T;
}
async function mutate<T = unknown>(
  request: APIRequestContext,
  name: string,
  data: object,
): Promise<T> {
  const response = await request.post(`/api/trpc/${name}`, { data });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()).result.data as T;
}

for (const scenario of [
  {
    title: 'forty-entrant rolling ladder rehearsal from venue QR through five published finals',
    count: 40,
    rounds: 3,
    kind: 'single_elimination',
    sizes: [8, 8, 8, 8, 8],
    total: 95,
  },
  {
    title: '36 entrants in a live rolling ladder with eight-player finals and placement sets',
    count: 36,
    rounds: 4,
    kind: 'placement',
    sizes: [8, 8, 8, 8, 4],
    total: 116,
  },
] as const)
  test(scenario.title, async ({ page, browser, baseURL }, info) => {
    test.setTimeout(scenario.kind === 'placement' ? 600_000 : 240_000);
    const login = await page.request.post('/api/auth/sign-in/email', {
      data: { email: 'admin@smashclub.dev', password: 'devpassword123' },
    });
    expect(login.ok()).toBe(true);
    const players = (
      await query<{ id: string; canonicalName: string; status: string }[]>(
        page.request,
        'admin.players',
      )
    )
      .filter(({ status }) => status === 'active')
      .slice(0, scenario.count);
    // The harness may use a minimal registry. Fill a shortfall with isolated synthetic entrants.
    while (players.length < scenario.count) {
      const canonicalName = `Ladder rehearsal ${players.length + 1} ${crypto.randomUUID().slice(0, 8)}`;
      const { playerId } = await mutate<{ playerId: string }>(page.request, 'admin.createPlayer', {
        canonicalName,
        displayName: canonicalName,
        companyCode: null,
        characters: [],
      });
      players.push({ id: playerId, canonicalName, status: 'active' });
    }
    const name =
      scenario.kind === 'placement'
        ? 'Thursday ladder · 36 players'
        : 'Forty-entrant tournament rehearsal';
    const { planId } = await mutate<{ planId: string }>(
      page.request,
      'admin.eventPlanner.createPlan',
      {
        name,
        eventDate: '2026-12-17T08:00:00Z',
        structure: 'pipeline',
        bracketMode: 'native',
        structureOptions: {
          roundRobinMeetings: 1,
          pipeline: {
            divisions: 1,
            qualification: {
              kind: 'ladder',
              rounds: scenario.rounds,
              ratingResponse: 'flat',
              roundScheduling: 'rolling',
            },
            finals: [
              { name: 'Championship', kind: scenario.kind, entrants: 8 },
              { name: 'Placement', kind: scenario.kind, entrants: 8 },
            ],
            repeatLast: true,
          },
        },
        rows: players.map((player, index) => ({
          lineNumber: index + 1,
          rawInput: player.canonicalName,
          cleanedName: player.canonicalName,
          playerId: player.id,
          companyId: null,
          resolutionMethod: 'manual',
        })),
      },
    );
    for (const procedure of ['admin.eventPlanner.freezeRoster', 'admin.eventPlanner.generatePools'])
      await mutate(page.request, procedure, { planId });
    await mutate(page.request, 'eventOps.softLockPools', { planId, confirm: true });
    await mutate(page.request, 'eventOps.settings', {
      planId,
      published: true,
      playerReports: true,
    });
    const [station] = await mutate<{ id: string }[]>(page.request, 'eventOps.saveStation', {
      planId,
      name: 'Main stage',
    });
    const snapshot = () =>
      query<PublicEventSnapshot>(page.request, 'eventOps.snapshot', { planId });
    const dispatch = async (command: object) =>
      mutate(page.request, 'eventOps.live.command', {
        planId,
        requestId: crypto.randomUUID(),
        command,
      });
    if (scenario.kind === 'placement') {
      await dispatch({
        kind: 'configureDispatch',
        capacity: 7,
        reservedStationIds: [station!.id],
        expectedResourceRevision: (await snapshot()).settings.resourceRevision,
      });
    } else
      await mutate(page.request, 'eventOps.configurePool', {
        planId,
        division: 'upper',
        poolIndex: 0,
        active: true,
        selfRun: true,
        autoAcceptScores: false,
        stationIds: [station!.id],
        expectedRevision: 0,
      });
    await mutate(page.request, 'eventOps.guests.configure', {
      planId,
      enabled: true,
      showOnOverlay: false,
    });
    const { token } = await mutate<{ token: string }>(page.request, 'eventOps.guests.invitation', {
      planId,
    });
    const initial = await snapshot();
    expect(initial.matches.filter(({ stage }) => stage === 'group')).toHaveLength(
      scenario.count / 2,
    );
    const target = initial.matches.find((match) => match.status === 'ready')!;
    const first = target.player1Name!;
    const second = target.player2Name!;
    if (scenario.kind === 'placement') {
      expect(initial.sharedDispatch?.capacity).toBe(7);
      await dispatch({
        kind: 'dispatch',
        stationId: null,
        matchId: target.id,
        expectedRevision: target.revision,
        expectedResourceRevision: initial.settings.resourceRevision,
        callOnly: true,
      });
      expect((await snapshot()).matches.find(({ id }) => id === target.id)).toMatchObject({
        called: true,
        stationId: null,
      });
    }
    // Real venue credential redemption, phone selection and an immediate official score.
    const guest = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 } });
    const broadcast = await browser.newContext({
      baseURL,
      viewport: { width: 1280, height: 720 },
      reducedMotion: 'reduce',
    });
    try {
      const phone = await guest.newPage();
      await phone.goto(`/play/${planId}#token=${encodeURIComponent(token)}`);
      const dialog = phone.getByRole('dialog', { name: 'Submit match' });
      const search = dialog.getByLabel('Find your name');
      await search.fill(first);
      await search.press('ArrowDown');
      await phone.keyboard.press('Enter');
      const winner = dialog.getByRole('group', { name: 'Who won?' });
      await winner.getByRole('button', { name: second, exact: true }).click();
      await dialog.getByRole('button', { name: '2–0', exact: true }).click();
      await winner.getByRole('button', { name: first, exact: true }).click();
      const submit = dialog.getByRole('button', { name: 'Submit result', exact: true });
      await expect(submit).toBeDisabled();
      await dialog.getByRole('button', { name: '2–1', exact: true }).click();
      await phone.screenshot({ path: info.outputPath('phone-score.png') });
      await submit.click();
      await expect(
        dialog.getByRole('status').filter({ hasText: 'Your report: 2 – 1 · Confirmed result' }),
      ).toBeVisible();
      await expect(dialog.getByText(/flag a different|TO approval/i)).toHaveCount(0);
      const overview = await query<{ reports: { id: string; matchId: string; status: string }[] }>(
        page.request,
        'eventOps.overview',
        { planId },
      );
      expect(overview.reports.filter((r) => r.matchId === target.id)).toMatchObject([
        { status: 'approved' },
      ]);
      expect((await snapshot()).matches.find(({ id }) => id === target.id)).toMatchObject({
        status: 'complete',
        score1: 2,
        score2: 1,
      });
      await dialog.getByRole('button', { name: 'Close dialog' }).click();
      const personal = phone.getByRole('region', { name: 'Your next match' });
      await chooseOption(
        personal.getByRole('combobox', { name: 'Find your matches' }),
        target.player1Id!,
      );
      await expect(personal).toContainText('Your rounds');
      await expect(personal).toContainText(second);
      await phone.screenshot({ path: info.outputPath('phone-round-one.png'), fullPage: true });

      const obs = await broadcast.newPage();
      await obs.goto(`/overlay/${planId}?presentation=progress&progressContent=standings`);
      await expect(
        obs.getByRole('heading', { name: 'Ladder standings', exact: true }),
      ).toBeVisible();
      await expect(obs.getByText('Starting order', { exact: true })).toBeVisible();
      await obs.screenshot({ path: info.outputPath('obs-round-one.png') });
      // Advance the actual native engine as a TO. Each ready set is recorded once, with its own revision.
      const playReady = async () => {
        for (let pass = 0; pass < 20; pass++) {
          const { matches } = await snapshot();
          const ready = matches.filter(({ status }) => status === 'ready');
          if (!ready.length) return;
          for (const match of ready)
            await mutate(page.request, 'eventOps.reportScore', {
              matchId: match.id,
              expectedRevision: match.revision,
              requestId: crypto.randomUUID(),
              score1: 2,
              score2: match.nativeSlot! % 2,
              outcome: 'played',
            });
        }
        throw new Error('Tournament draw did not settle');
      };
      await playReady();
      const qualification = await snapshot();
      expect(qualification.qualification?.[0]?.complete).toBe(true);
      expect(
        qualification.matches.filter(
          ({ stage, status }) => stage === 'group' && status === 'complete',
        ),
      ).toHaveLength((scenario.count * scenario.rounds) / 2);
      await page.goto(`/operate/${planId}?view=draw`);
      await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
      await page.screenshot({ path: info.outputPath('to-draw.png') });
      const preview = await query<{ revisionToken: string }>(
        page.request,
        'eventOps.native.preview',
        { planId },
      );
      await mutate(page.request, 'eventOps.native.generate', {
        planId,
        revisionToken: preview.revisionToken,
      });
      const finals = await snapshot();
      expect(finals.nativeBrackets.map(({ entrantIds }) => entrantIds.length)).toEqual(
        scenario.sizes,
      );
      expect(new Set(finals.nativeBrackets.flatMap(({ entrantIds }) => entrantIds)).size).toBe(
        scenario.count,
      );
      if (scenario.kind === 'placement') {
        const placements = finals.matches.filter((match) => match.placement);
        // Each eight-player draw adds a bronze match. The four-player draw already had one.
        expect(placements).toHaveLength(13);
        for (const match of placements) {
          expect(match.parent1Outcome).toBe('loser');
          expect(match.parent2Outcome).toBe('loser');
        }
      }
      await obs.reload();
      await expect(obs.getByText('Final qualification standings', { exact: true })).toBeVisible();
      await obs.setViewportSize({ width: 1920, height: 1080 });
      await obs.screenshot({ path: info.outputPath('obs-final-order.png') });
      await phone.reload();
      await expect(phone.getByRole('tab', { name: 'Stage 2 – Bracket' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(phone.getByRole('tabpanel', { name: 'Stage 2 – Bracket' })).toContainText(first);
      await phone.screenshot({ path: info.outputPath('phone-finals.png'), fullPage: true });
      await playReady();
      const finished = await snapshot();
      expect(finished.nativeBrackets.every(({ complete, winnerId }) => complete && winnerId)).toBe(
        true,
      );
      expect(finished.matches.filter(({ status }) => status === 'complete')).toHaveLength(
        scenario.total,
      );
      await mutate(page.request, 'eventOps.native.finalize', { planId });
      await expect.poll(async () => (await snapshot()).plan.status).toBe('complete');
      await phone.reload();
      await expect(personal).toContainText('Previous finals matches');
      await expect(
        phone.getByRole('button', { name: 'Reporting closed', exact: true }),
      ).toBeDisabled();
      await expect(phone.getByRole('tab', { name: 'Stage 2 – Bracket' })).toBeVisible();
    } finally {
      await guest.close();
      await broadcast.close();
    }
  });
