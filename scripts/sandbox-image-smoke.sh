#!/usr/bin/env bash
set -euo pipefail

image=${1:?Pass the sandbox image to test}
container="$(docker run -d --network none "$image")"
cleanup() {
  status=$?
  if (( status != 0 )); then docker logs --tail 35 "$container" >&2; fi
  docker rm -f "$container" >/dev/null
}
trap cleanup EXIT

ready=false
for _ in {1..90}; do
  if docker exec "$container" node -e 'fetch("http://127.0.0.1:3310/healthz").then(async r => { if (!(await r.json()).ok) process.exitCode = 1; }).catch(() => { process.exitCode = 1; });' >/dev/null 2>&1; then
    ready=true
    break
  fi
  if [[ "$(docker inspect --format '{{.State.Running}}' "$container")" != true ]]; then break; fi
  sleep 1
done
test "$ready" = true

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
for (let pass = 0; pass < 20 && !state.qualification[0].complete; pass++) {
  const ready = state.matches.filter(({ status }) => status === 'ready');
  assert.ok(ready.length, 'Practice qualification stalled.');
  for (const match of ready) await report(match);
  state = await rpc('eventOps.snapshot', { planId: practice.id });
}
assert.equal(state.qualification[0].complete, true);
const preview = await rpc('eventOps.native.preview', { planId: practice.id });
assert.equal(preview.allowed, true);
await rpc('eventOps.native.generate', {
  planId: practice.id,
  revisionToken: preview.revisionToken,
}, true);
state = await rpc('eventOps.snapshot', { planId: practice.id });
assert.equal(state.nativeBrackets.length, 5);
assert.equal(state.nativeBrackets[0].title, 'Championship');
console.log('Sandbox login, 40 entrants, 12 stations, overlapping ladder rounds and five finals verified.');

JS
