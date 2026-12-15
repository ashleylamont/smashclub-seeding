#!/usr/bin/env bash
set -euo pipefail

image=${1:?Pass the sandbox image to test}
container=
cleanup() {
  status=$?
  if [[ -z "$container" ]]; then return; fi
  if (( status != 0 )); then docker logs --tail 35 "$container" >&2; fi
  docker rm -f "$container" >/dev/null
}
trap cleanup EXIT

start_sandbox() {
  container="$(docker run -d --network none "$@" "$image")"
  for _ in {1..90}; do
    if docker exec "$container" node -e 'fetch("http://127.0.0.1:3310/healthz").then(async r => { if (!(await r.json()).ok) process.exitCode = 1; }).catch(() => { process.exitCode = 1; });' >/dev/null 2>&1; then
      return
    fi
    if [[ "$(docker inspect --format '{{.State.Running}}' "$container")" != true ]]; then break; fi
    sleep 1
  done
  return 1
}

start_sandbox
docker exec -i "$container" node --input-type=module - <<'JS'
import assert from 'node:assert/strict';
const origin = 'http://127.0.0.1:3310';
const home = await fetch(origin);
assert.equal(home.status, 200);
assert.match(await home.text(), /<script[^>]*src="\/assets\//);
const login = await fetch(`${origin}/api/auth/sign-in/email`, {
  method: 'POST',
  headers: { origin, 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'admin@smashclub.dev', password: 'devpassword123' }),
});
assert.equal(login.status, 200, await login.text());
const cookie = login.headers.getSetCookie().map((header) => header.split(';')[0]).join('; ');
async function rpc(name, input, write = false) {
  const url = new URL(`/api/trpc/${name}`, origin);
  if (input && !write) url.searchParams.set('input', JSON.stringify(input));
  const response = await fetch(url, {
    method: write ? 'POST' : 'GET',
    signal: AbortSignal.timeout(20000),
    headers: { origin, cookie, ...(write && { 'content-type': 'application/json' }) },
    ...(write && { body: JSON.stringify(input) }),
  });
  const raw = await response.text();
  assert.ok(response.ok, name + ': ' + raw);
  return JSON.parse(raw).result.data;
}
const plans = await rpc('admin.eventPlanner.plans');
const broadcast = plans.find((plan) => plan.name === 'Broadcast rehearsal · 36 entrants');
assert.ok(broadcast);
const broadcastState = await rpc('eventOps.snapshot', { planId: broadcast.id });
assert.equal(broadcastState.qualification[0].standings.length, 36);
assert.equal(broadcastState.qualification[0].standingsThroughRound, 2);
assert.equal(broadcastState.qualification[0].played, 6);
const stage = broadcastState.stations.find(({ name }) => name === 'Main stage');
const onAir = broadcastState.matches.find(({ id }) => id === stage.currentMatchId);
assert.equal(onAir.status, 'playing');
assert.equal(onAir.stationId, stage.id);
assert.equal(onAir.score1 ?? 0, 0);
assert.equal(onAir.score2 ?? 0, 0);
assert.ok(onAir.player1Characters.length && onAir.player2Characters.length);
assert.ok((await rpc('eventOps.guests.overlayInvitation', { planId: broadcast.id }))?.token);
for (const [shortcut, page] of Object.entries({
  desk: 'capture', obs: 'capture', overlay: 'overlay', event: 'play',
})) {
  const response = await fetch(`${origin}/api/rehearsal/${shortcut}`);
  assert.equal(response.status, 200);
  const { pathname, searchParams } = new URL(response.url);
  assert.equal(pathname, `/${page}/${broadcast.id}`);
  if (page !== 'play') assert.equal(searchParams.get('station'), stage.id);
  if (page === 'capture') assert.equal(searchParams.get('source'), shortcut === 'obs' ? 'obs' : null);
  if (page === 'overlay') {
    assert.equal(searchParams.get('capture'), '1');
    assert.equal(searchParams.get('controls'), '0');
    assert.equal(searchParams.get('presentation'), 'event');
  }
}
console.log('Broadcast rehearsal verified with a live set and stable desk and overlay links.');
const practice = plans.find((plan) => plan.name === 'Practice Ladder · 40 entrants');
assert.ok(practice);
const { entries, plan } = await rpc('admin.eventPlanner.plan', { planId: practice.id });
assert.equal(entries.length, 40);
assert.equal(entries.filter(({ cleanedName }) => cleanedName.startsWith('New Entrant ')).length, 10);
assert.equal(plan.structureOptions.pipeline.qualification.roundScheduling, 'rolling');
assert.equal(plan.structureOptions.pipeline.qualification.ratingResponse, 'flat');
await rpc('eventOps.softLockPools', { planId: practice.id, confirm: true }, true);
let state = await rpc('eventOps.snapshot', { planId: practice.id });
assert.equal(state.stations.length, 12);
assert.equal(state.matches.filter(({ status }) => status === 'ready').length, 20);
async function report(match) {
  await rpc('eventOps.reportScore', {
    matchId: match.id,
    expectedRevision: match.revision,
    requestId: crypto.randomUUID(),
    score1: 2,
    score2: 0,
    outcome: 'played',
  }, true);
}
const firstRound = state.matches.filter(({ status }) => status === 'ready');
for (const match of firstRound.slice(0, 14)) await report(match);
state = await rpc('eventOps.snapshot', { planId: practice.id });
assert.deepEqual(state.qualification[0].activeRounds.map(({ round }) => round), [1, 2]);
async function drawFinals(planId, state) {
  for (let pass = 0; pass < 20 && !state.qualification[0].complete; pass++) {
    const ready = state.matches.filter(({ status }) => status === 'ready');
    assert.ok(ready.length, 'Practice qualification stalled.');
    for (const match of ready) await report(match);
    state = await rpc('eventOps.snapshot', { planId });
  }
  assert.equal(state.qualification[0].complete, true);
  const preview = await rpc('eventOps.native.preview', { planId });
  assert.equal(preview.allowed, true, preview.issues.join(' '));
  await rpc('eventOps.native.generate', { planId, revisionToken: preview.revisionToken }, true);
  return rpc('eventOps.snapshot', { planId });
}
state = await drawFinals(practice.id, state);
assert.equal(state.nativeBrackets.length, 5);
assert.equal(state.nativeBrackets[0].title, 'Championship');

const underway = plans.find((plan) => plan.name === 'Practice Ladder · In progress');
assert.ok(underway);
state = await rpc('eventOps.snapshot', { planId: underway.id });
assert.equal(state.plan.status, 'underway');
assert.equal(state.plan.liveOwned, true);
assert.equal(state.nativeBrackets.length, 0);
const [ladder] = state.qualification;
assert.equal(ladder.round, 3);
assert.equal(ladder.rounds, 4);
assert.equal(ladder.standingsThroughRound, 2);
assert.equal(ladder.complete, false);
assert.equal(ladder.played, 4);
assert.equal(ladder.scheduled, 8);
assert.equal(ladder.standings.length, 16);
assert.equal(state.matches.filter(({ outcome }) => outcome === 'played').length, 20);
assert.equal((await rpc('eventOps.native.preview', { planId: underway.id })).allowed, false);

state = await drawFinals(underway.id, state);
assert.equal(state.nativeBrackets.length, 1);
const [championship] = state.nativeBrackets;
assert.equal(championship.entrantIds.length, 16);
const opening = state.matches.filter((match) =>
  match.nativeBracketId === championship.id && match.nativeRound === 1);
assert.equal(opening.length, 8);
for (const match of opening) await report(match);
state = await rpc('eventOps.snapshot', { planId: underway.id });
const placements = state.matches.filter((match) =>
  match.nativeBracketId === championship.id &&
  match.parent1Outcome === 'loser' && match.parent2Outcome === 'loser');
assert.equal(placements.length, 5);
const openingPlacements = placements.filter((match) => match.nativeRound === 2);
assert.equal(openingPlacements.length, 4);
for (const match of openingPlacements) {
  assert.equal(match.status, 'ready');
  assert.equal(match.player1Id, opening.find(({ id }) => id === match.parent1MatchId).player2Id);
  assert.equal(match.player2Id, opening.find(({ id }) => id === match.parent2MatchId).player2Id);
}
const bronze = placements.find((match) => match.nativeRound === 4);
assert.ok(bronze);
assert.notEqual(bronze.status, 'ready');
for (const round of [2, 3]) {
  const winners = state.matches.filter((match) =>
    match.nativeBracketId === championship.id && match.nativeRound === round &&
    match.parent1Outcome !== 'loser');
  assert.equal(winners.length, round === 2 ? 4 : 2);
  for (const match of winners) await report(match);
  state = await rpc('eventOps.snapshot', { planId: underway.id });
  if (round === 3) {
    const ready = state.matches.find(({ id }) => id === bronze.id);
    assert.equal(ready.status, 'ready');
    assert.deepEqual(new Set([ready.player1Id, ready.player2Id]),
      new Set(winners.map(({ player2Id }) => player2Id)));
  }
}
console.log('Sandbox login, fresh practice ladder, seeded round three and Championship placement feeds verified.');
JS

docker rm -f "$container" >/dev/null
container=
start_sandbox -e SANDBOX_PUBLIC_URL=https://practice.example.test -e TRUST_PROXY=true
[[ "$(docker logs "$container" 2>&1)" == *'in-progress practice ladder desk: https://practice.example.test/operate/'* ]]
docker exec -i "$container" node --input-type=module - <<'JS'
import assert from 'node:assert/strict';
const local = 'http://127.0.0.1:3310';
const origin = process.env.SANDBOX_PUBLIC_URL;
const headers = { host: new URL(origin).host, 'x-forwarded-proto': 'https', origin };
const signIn = (origin) => fetch(`${local}/api/auth/sign-in/email`, {
  method: 'POST',
  headers: { ...headers, origin, 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'organiser@smashclub.dev', password: 'devpassword123' }),
});
assert.equal((await signIn('https://untrusted.example.test')).status, 403);
const login = await signIn(origin);
assert.equal(login.status, 200, await login.text());
const cookies = login.headers.getSetCookie();
assert.ok(cookies.some((header) => /^__Secure-.*session_token=.*; Secure(?:;|$)/.test(header)));
const session = await fetch(`${local}/api/auth/get-session`, {
  headers: { ...headers, cookie: cookies.map((header) => header.split(';')[0]).join('; ') },
});
assert.equal(session.status, 200);
assert.equal((await session.json()).user.email, 'organiser@smashclub.dev');
console.log('Sandbox HTTPS proxy origin, secure organiser session and rejection of unrelated origins verified.');
JS
