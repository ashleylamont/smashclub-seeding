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

test('forty-entrant rolling ladder rehearsal from venue QR through five published finals', async ({
  page,
  browser,
  baseURL,
}, info) => {
  test.setTimeout(240_000);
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
    .slice(0, 40);
  // The harness may use a minimal registry. Fill a shortfall with isolated synthetic entrants.
  while (players.length < 40) {
    const canonicalName = `Ladder rehearsal ${players.length + 1} ${crypto.randomUUID().slice(0, 8)}`;
    const { playerId } = await mutate<{ playerId: string }>(page.request, 'admin.createPlayer', {
      canonicalName,
      displayName: canonicalName,
      companyCode: null,
      characters: [],
    });
    players.push({ id: playerId, canonicalName, status: 'active' });
  }
  const name = 'Forty-entrant tournament rehearsal';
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
            rounds: 3,
            ratingResponse: 'flat',
            roundScheduling: 'rolling',
          },
          finals: [
            { name: 'Championship', kind: 'single_elimination', entrants: 8 },
            { name: 'Placement', kind: 'single_elimination', entrants: 8 },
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
    scoreReportingMode: 'to_review',
  });
  const [station] = await mutate<{ id: string }[]>(page.request, 'eventOps.saveStation', {
    planId,
    name: 'Stage',
  });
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
  const snapshot = () => query<PublicEventSnapshot>(page.request, 'eventOps.snapshot', { planId });
  const initial = await snapshot();
  expect(initial.matches.filter(({ stage }) => stage === 'group')).toHaveLength(20);
  const target = initial.matches.find((match) => match.status === 'ready')!;
  const first = target.player1Name!;
  const second = target.player2Name!;
  // Real venue credential redemption, phone selection and pending score receipt.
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
    await dialog.getByRole('button', { name: `${first}: 2 games`, exact: true }).click();
    await dialog.getByRole('button', { name: `${second}: 1 game`, exact: true }).click();
    await dialog.getByRole('button', { name: 'Submit for approval', exact: true }).click();
    await expect(
      dialog.getByRole('status').filter({ hasText: 'Your report: 2 – 1 · Awaiting TO approval' }),
    ).toBeVisible();
    const pending = await query<{ reports: { id: string; matchId: string; status: string }[] }>(
      page.request,
      'eventOps.overview',
      { planId },
    );
    const report = pending.reports.find(
      ({ matchId, status }) => matchId === target.id && status === 'pending',
    );
    expect(report).toBeDefined();
    await mutate(page.request, 'eventOps.reviewReport', { reportId: report!.id, approve: true });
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
    await expect(personal).toContainText('Previous matches');
    await expect(personal).toContainText(second);
    await phone.screenshot({ path: info.outputPath('phone-round-one.png'), fullPage: true });

    const obs = await broadcast.newPage();
    await obs.goto(`/overlay/${planId}?presentation=progress&progressContent=standings`);
    await expect(obs.getByRole('heading', { name: 'Ladder standings', exact: true })).toBeVisible();
    await expect(obs.getByText('Championship (places 1–8) · Projected bracket')).toBeVisible();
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
    ).toHaveLength(60);
    await page.goto(`/operate/${planId}?view=draw`);
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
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
    expect(finals.nativeBrackets.map(({ entrantIds }) => entrantIds.length)).toEqual([
      8, 8, 8, 8, 8,
    ]);
    expect(new Set(finals.nativeBrackets.flatMap(({ entrantIds }) => entrantIds)).size).toBe(40);
    await obs.reload();
    await expect(obs.getByText('Championship (places 1–8) · Confirmed bracket')).toBeVisible();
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
    expect(finished.matches.filter(({ status }) => status === 'complete')).toHaveLength(95);
    await mutate(page.request, 'eventOps.native.finalize', { planId });
    await expect.poll(async () => (await snapshot()).plan.status).toBe('complete');
    await phone.reload();
    await expect(personal).toContainText('Previous matches');
    await expect(
      phone.getByRole('button', { name: 'Reporting closed', exact: true }),
    ).toBeDisabled();
    await expect(phone.getByRole('tab', { name: 'Stage 2 – Bracket' })).toBeVisible();
  } finally {
    await guest.close();
    await broadcast.close();
  }
});
