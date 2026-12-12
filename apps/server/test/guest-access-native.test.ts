import { afterAll, beforeAll, expect, it } from 'vitest';
import { InMemoryStore } from '@rotorsoft/act';
import type { Db } from '@smashclub/db';
import { createTestDb } from './helpers/testDb';
import { nativeAdmin, seedNativeDraft } from './helpers/nativeLiveFixture';
import { createNativeRuntime, type NativeRuntime } from '../src/tournament/runtime';
import { appRouter } from '../src/trpc/router';
import { loadEnv } from '../src/env';
import { ChallongeClient } from '../src/challonge/client';
import { RecomputeTrigger } from '../src/recompute/trigger';
import { redeemGuest } from '../src/event-operations/guests';

let db: Db, close: () => Promise<void>, runtime: NativeRuntime;
beforeAll(async () => {
  ({ db, close } = await createTestDb());
  runtime = createNativeRuntime(db, new InMemoryStore());
});
afterAll(async () => {
  await runtime.shutdown();
  await close();
});
function caller(user: typeof nativeAdmin | null = nativeAdmin) {
  return appRouter.createCaller({
    db,
    nativeRuntime: runtime,
    user,
    env: loadEnv({ DATABASE_URL: 'pglite://memory', NODE_ENV: 'test' }),
    challonge: new ChallongeClient({}),
    recomputeTrigger: new RecomputeTrigger(db),
  });
}

it('discovers native publication, format and draw pauses from authoritative live state', async () => {
  const planId = await seedNativeDraft(db);
  const to = caller();
  const publicApi = caller(null);
  const find = async () =>
    (await publicApi.eventOps.publicEvents()).find((event) => event.id === planId);
  await to.eventOps.settings({ planId, published: false, playerReports: false });
  expect(await find()).toBeUndefined();
  await to.eventOps.settings({ planId, published: true, playerReports: false });
  expect(await find()).toMatchObject({
    status: 'pools_ready',
    drawPaused: false,
    competitionFormat: 'singles',
  });
  await to.eventOps.softLockPools({ planId, confirm: true });
  expect(await find()).toMatchObject({
    status: 'underway',
    drawPaused: false,
    competitionFormat: 'singles',
  });
  await runtime.command(nativeAdmin, planId, 'pause-discovery', { kind: 'unlock' });
  expect(await find()).toMatchObject({ status: 'underway', drawPaused: true });
  await runtime.command(nativeAdmin, planId, 'resume-discovery', { kind: 'relock' });
  expect(await find()).toMatchObject({ status: 'underway', drawPaused: false });
  await to.eventOps.settings({ planId, published: false, playerReports: false });
  expect(await find()).toBeUndefined();
  await to.eventOps.settings({ planId, published: true, playerReports: false });
  await runtime.command(nativeAdmin, planId, 'close-discovery', {
    kind: 'cancel',
    reason: 'Synthetic event finished',
  });
  expect(await find()).toMatchObject({ status: 'cancelled', drawPaused: false });
});
async function night() {
  const planId = await seedNativeDraft(db);
  const to = caller();
  await to.eventOps.softLockPools({ planId, confirm: true });
  await to.eventOps.settings({
    planId,
    published: true,
    playerReports: false,
    scoreReportingMode: 'to_review',
  });
  await to.eventOps.guests.configure({ planId, enabled: true, showOnOverlay: false });
  const invitation = await to.eventOps.guests.invitation({ planId });
  // Exercise a pass redeemed before a full event evening, not just an unaged token.
  const pass = await redeemGuest(
    db,
    { planId, token: invitation!.token },
    'synthetic-venue',
    Date.now() - 8 * 60 * 60_000,
    runtime,
  );
  return { planId, ...pass };
}

it('keeps aged native passes usable, private, idempotent and revocable independently of sign-in reporting', async () => {
  const pass = await night();
  const guest = caller(null);
  const before = await guest.eventOps.guests.matches(pass);
  expect(before.expiresAt).toBeNull();
  const match = before.matches.find((item) => item.status === 'ready')!;
  const input = {
    ...pass,
    matchId: match.id,
    expectedRevision: match.revision,
    requestId: 'aged-guest-report',
    score1: 2,
    score2: 0,
  };
  const result = await guest.eventOps.guests.submit(input);
  expect(result).toMatchObject({ status: 'approved', isDispute: false });
  expect(await guest.eventOps.guests.submit(input)).toEqual(result);
  const own = await guest.eventOps.guests.matches(pass);
  expect(own.reports).toHaveLength(1);
  const recorded = own.matches.find((item) => item.id === match.id)!;
  expect(recorded).toMatchObject({ status: 'complete', score1: 2, score2: 0 });
  for (const expectedRevision of [match.revision, recorded.revision]) {
    await expect(
      guest.eventOps.guests.submit({
        ...input,
        requestId: `second-${expectedRevision}`,
        expectedRevision,
        score1: 0,
        score2: 2,
      }),
    ).rejects.toThrow(/already recorded/);
  }
  expect((await guest.eventOps.guests.matches(pass)).reports).toHaveLength(1);
  await caller().eventOps.reportScore({
    matchId: match.id,
    expectedRevision: recorded.revision,
    requestId: 'correct',
    score1: 0,
    score2: 2,
    outcome: 'played',
  });
  expect(
    (await guest.eventOps.guests.matches(pass)).matches.find((item) => item.id === match.id),
  ).toMatchObject({ score1: 0, score2: 2 });
  expect(JSON.stringify(await guest.eventOps.snapshot({ planId: pass.planId }))).not.toContain(
    pass.sessionToken,
  );
  expect(JSON.stringify(await runtime.replay(pass.planId))).not.toContain(pass.sessionToken);
  await caller().eventOps.guests.rotate({ planId: pass.planId });
  await expect(guest.eventOps.guests.submit(input)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await expect(guest.eventOps.guests.matches(pass)).rejects.toMatchObject({ code: 'FORBIDDEN' });
});

it('rejects cross-event passes, disabled guest access and closed native events', async () => {
  const pass = await night();
  const other = await night();
  const guest = caller(null);
  await expect(
    guest.eventOps.guests.matches({ ...pass, planId: other.planId }),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await caller().eventOps.guests.configure({
    planId: pass.planId,
    enabled: false,
    showOnOverlay: false,
  });
  await expect(guest.eventOps.guests.matches(pass)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  await runtime.command(nativeAdmin, other.planId, 'close-with-pass', {
    kind: 'cancel',
    reason: 'End synthetic event',
  });
  await expect(guest.eventOps.guests.matches(other)).rejects.toMatchObject({ code: 'FORBIDDEN' });
});
