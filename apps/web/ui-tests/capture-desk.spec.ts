/// <reference lib="dom.asynciterable" />
import { expect, test, type Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { mockEvent, PLAN_ID, ready } from './fixtures';

const path = `/capture/${PLAN_ID}`;
const overlay = `/overlay/${PLAN_ID}`;
for (const theme of ['light', 'dark'] as const) {
  test(`capture desk · ${theme} · long player, keyboard control and private output`, async ({
    page,
  }) => {
    const { snapshot, unexpected } = await mockEvent(page, { role: 'admin' });
    const station = snapshot.stations[0].id;
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width: theme === 'dark' ? 1440 : 390, height: 900 });
    await page.goto(`${path}?station=${station}&source=obs`);
    await expect(page.getByLabel('OBS WebSocket password')).toBeVisible();
    await page.getByLabel('OBS WebSocket password').fill('never-in-the-source');
    const compact = page.getByRole('switch', { name: 'Float scores over gameplay' });
    await compact.focus();
    await page.keyboard.press('Space');
    await expect(compact).toBeChecked();
    const link = page.getByRole('link', { name: 'Open overlay ↗' });
    const url = new URL((await link.getAttribute('href'))!);
    expect(url.pathname).toBe(overlay);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      station,
      camera: '1',
      controls: '0',
      gameAspect: '16:9',
      capture: '1',
      presentation: 'event',
      compact: '1',
      recentResults: 'ticker',
      ladderStandings: '1',
    });
    await ready(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const results = await new AxeBuilder({ page }).include('.capture-desk').analyze();
    expect(results.violations.map((v) => [v.id, v.nodes[0].target])).toEqual([]);
    expect(unexpected).toEqual([]);
  });
}
test('a signed-out visitor is never shown the operator inputs', async ({ page }) => {
  const { unexpected } = await mockEvent(page);
  await page.goto(path);
  await expect(page.getByText('Sign in with an organiser account for this event.')).toBeVisible();
  await expect(page.getByText('Share tab or window')).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

test('local preview needs an explicit share and an explicit publish. A win counts once, leaving confirmation to a TO', async ({
  page,
}) => {
  const { overview, mutationResponses, submissions, unexpected } = await mockEvent(page, {
    role: 'admin',
  });
  const match = overview.matches.find((m) => m.status === 'playing')!;
  Object.assign(match, { score1: 0, score2: 0, progressRevision: 3 });
  const packets: unknown[] = [],
    commands: unknown[] = [];
  mutationResponses.set('eventOps.capture', (packet) => {
    packets.push(packet);
    return { ok: true };
  });
  mutationResponses.set('eventOps.live.command', (command) => {
    commands.push(command);
    return {};
  });
  await mockGame(page);
  await page.goto(`${path}?station=${match.stationId}`);
  await page.getByText('Share tab or window').click();
  await expect(page.getByText('3 – 3 stocks')).toBeVisible({ timeout: 10000 });
  expect(packets).toHaveLength(0);
  await page.getByRole('switch', { name: 'Send stats to overlay' }).click();
  await page.getByRole('button', { name: 'Confirm sides', exact: true }).click();
  await page.getByRole('switch', { name: 'Count game wins' }).click();
  for (const n of [2, 1, 0]) {
    await page.evaluate((count) => {
      document.body.dataset.remaining = String(count);
    }, n);
    await expect(page.getByText(`3 – ${n} stocks`)).toBeVisible();
  }
  await expect.poll(() => commands.length).toBe(1);
  expect(commands[0]).toMatchObject({
    command: { kind: 'progress', expectedProgressRevision: 3, score1: 1, score2: 0 },
  });
  expect(submissions).toHaveLength(0);
  expect(packets[0]).toMatchObject({
    stationId: match.stationId,
    matchId: match.id,
    frame: { phase: 'playing', stocks: [3, 3] },
  });
  await page.getByRole('button', { name: 'Stop capture' }).click();
  await expect(page.getByText('No input')).toBeVisible();
  expect(unexpected).toEqual([]);
});

async function mockCaptureEvents(page: Page) {
  await page.addInitScript(() => {
    class Events {
      addEventListener(name: string, fn: EventListener) {
        window.addEventListener(name, fn);
      }
      close() {}
    }
    Object.assign(window, { EventSource: Events });
  });
}

async function receive(page: Page, packet: unknown) {
  await page.evaluate(
    (data) => window.dispatchEvent(new MessageEvent('capture', { data: JSON.stringify(data) })),
    packet,
  );
}
test('public source ignores stale readings, reacts once, clears lost signal and shows only a settled pick', async ({
  page,
}) => {
  const { snapshot, unexpected, queryResponses } = await mockEvent(page);
  const m = snapshot.matches.find((m) => m.status === 'playing')!;
  const station = m.stationId!;
  Object.assign(snapshot, { crowdPickMatchIds: [m.id] });
  Object.assign(m, { score1: 0, score2: 0, player1Name: 'Left', player2Name: 'Right' });
  const packet = {
    planId: PLAN_ID,
    stationId: station,
    matchId: m.id,
    revision: m.revision,
    sideRevision: 0,
    frame: { phase: 'playing', stocks: [2, 1], game: 1, damage: [123, 40] },
  };
  await mockCaptureEvents(page);
  await page.clock.install();
  await page.goto(`${overlay}?station=${station}&camera=1&compact=1&capture=1&controls=0`);
  await expect(page.getByLabel('Current match')).toBeVisible();
  await ready(page);
  await receive(page, { ...packet, sideRevision: 1 });
  await expect(page.locator('.capture-meter')).toHaveCount(0);
  await receive(page, packet);
  await expect(page.locator('.capture-meter')).toHaveCount(2);
  await expect(page.getByText('123%')).toBeVisible();
  const game = await page.getByLabel('Transparent game capture area').boundingBox();
  const bar = await page.getByLabel('Current match').boundingBox();
  expect(bar!.x + bar!.width).toBeLessThanOrEqual(game!.x + game!.width * 0.85);
  await receive(page, { ...packet, frame: { ...packet.frame, fighters: ['link', 'dr-mario'] } });
  await expect(page.getByRole('img', { name: 'Link', exact: true })).toBeVisible();
  await expect(page.getByLabel('Transparent camera capture area')).toBeVisible();
  await receive(page, {
    ...packet,
    frame: { phase: 'finished', game: 1, stocks: [2, 0], winner: 0 },
  });
  await expect(page.locator('.capture-win')).toContainText('Left');
  await page.clock.fastForward(3700);
  await expect(page.locator('.capture-meter')).toHaveCount(0);
  await expect(page.locator('.capture-win')).toHaveCount(0);
  Object.assign(m, {
    status: 'complete',
    winnerId: m.player1Id,
    score1: 2,
    score2: 1,
    outcome: 'played',
    stationId: null,
  });
  Object.assign(snapshot, { crowdPickMatchIds: undefined });
  queryResponses.set('eventOps.crowdPicks.match', () => ({
    status: 'settled',
    sides: [
      { name: 'Left', pickers: [{ name: 'Ada' }], legacyCount: 1 },
      { name: 'Right', pickers: [{ name: 'Sol' }], legacyCount: 0 },
    ],
  }));
  await page.clock.fastForward(2600);
  await expect(page.locator('.capture-verdict')).toContainText('Ada');
  await expect(page.locator('.capture-verdict')).toContainText('Sol');
  await page.clock.fastForward(7500);
  await expect(page.locator('.capture-verdict')).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

test('remote set completion keeps the winner on air without crowd picks or a final capture packet', async ({
  page,
}, info) => {
  const { snapshot, unexpected } = await mockEvent(page);
  const match = snapshot.matches.find((m) => m.status === 'playing')!;
  const station = match.stationId;
  Object.assign(snapshot, { crowdPickMatchIds: undefined });
  Object.assign(match, { player1Name: 'Left', player2Name: 'West', score1: 1, score2: 1 });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await mockCaptureEvents(page);
  await page.clock.install();
  await page.goto(`${overlay}?station=${station}&capture=1&presentation=event&controls=0`);
  await expect(page.getByLabel('Current match')).toBeVisible();
  await ready(page);
  Object.assign(match, {
    stationId: null,
    status: 'complete',
    winnerId: match.player2Id,
    score1: 1,
    score2: 2,
    outcome: 'played',
  });
  await page.clock.fastForward(2600);
  const result = page.locator('.capture-set-winner');
  await expect(result).toContainText('West');
  await expect(result).toContainText('2–1');
  await expect(result).toContainText('Set winner');
  await page.screenshot({ path: info.outputPath('remote-win.png') });
  await page.clock.fastForward(7500);
  await expect(result).toBeVisible();
  await page.clock.fastForward(3200);
  await expect(result).toHaveCount(0);
  await page.reload();
  await ready(page);
  await expect(result).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

async function mockObs(page: Page) {
  let requests = 0;
  const calls: string[] = [];
  let jpeg = '';
  let scene = 'Gameplay';
  let buffering = false;
  await page.routeWebSocket('ws://127.0.0.1:4455/', (ws) => {
    requests++;
    ws.onMessage((payload) => {
      const { op, d } = JSON.parse(String(payload));
      if (op === 1) {
        expect(d.authentication).toBeTruthy();
        expect(d.authentication).not.toBe('local-secret');
        ws.send(JSON.stringify({ op: 2, d: { negotiatedRpcVersion: 1 } }));
        return;
      }
      const { requestId, requestType } = d;
      calls.push(requestType);
      if (requestType === 'SetCurrentProgramScene') scene = d.requestData.sceneName;
      if (requestType === 'StartReplayBuffer') buffering = true;
      const results: Record<string, unknown> = {
        GetReplayBufferStatus: { outputActive: buffering },
        GetCurrentProgramScene: { currentProgramSceneName: scene },
        GetInputList: { inputs: [{ inputName: 'Clean HDMI' }] },
        GetSceneList: {
          scenes: [{ sceneName: 'Gameplay' }, { sceneName: 'Side by side' }],
          currentProgramSceneName: 'Gameplay',
        },
        GetSourceScreenshot: { imageData: jpeg },
      };
      ws.send(
        JSON.stringify({
          op: 7,
          d: { requestId, requestStatus: { result: true }, responseData: results[requestType] },
        }),
      );
    });
    ws.send(
      JSON.stringify({ op: 0, d: { authentication: { challenge: 'sample', salt: 'sample' } } }),
    );
  });
  return {
    calls,
    get requests() {
      return requests;
    },
    get scene() {
      return scene;
    },
    set jpeg(value: string) {
      jpeg = value;
    },
  };
}

test('OBS connects only on request and disconnecting restores the browser fallback', async ({
  page,
}) => {
  const { unexpected } = await mockEvent(page, { role: 'admin' });
  const obs = await mockObs(page);
  const { calls } = obs;
  await page.goto(`${path}?source=obs`);
  const password = page.getByLabel('OBS WebSocket password');
  await password.fill('local-secret');
  obs.jpeg = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1920;
    canvas.height = 1080;
    return canvas.toDataURL('image/jpeg');
  });
  expect(obs.requests).toBe(0);
  await password.press('Enter');
  await page.getByRole('combobox', { name: 'Game input' }).click();
  await page.getByRole('option', { name: 'Clean HDMI' }).click();
  await page.getByRole('combobox', { name: 'After a win' }).click();
  await page.getByRole('option', { name: 'Game + camera · 50/50' }).click();
  await expect(page.getByText('Start OBS capture')).toBeDisabled();
  await page.getByRole('combobox', { name: 'Split-screen scene' }).click();
  await page.getByRole('option', { name: 'Side by side' }).click();
  await page.getByText('Start OBS capture').click();
  await expect(page.getByText('Waiting for game')).toBeVisible();
  await expect
    .poll(() => calls.filter((c) => c === 'GetSourceScreenshot').length)
    .toBeGreaterThan(1);
  expect(calls).not.toContain('SetCurrentProgramScene');
  await page.getByRole('button', { name: 'Show split screen for 4s' }).click();
  await expect.poll(() => obs.scene).toBe('Side by side');
  await page.getByRole('button', { name: 'End shot' }).click();
  await expect.poll(() => obs.scene).toBe('Gameplay');
  await page.getByText('Stop capture').click();
  await page.getByRole('combobox', { name: 'Game source' }).click();
  await page.getByRole('option', { name: 'Tab or window' }).click();
  await expect(page.getByText('Share tab or window')).toBeVisible();
  expect(calls.filter((call) => call === 'SetCurrentProgramScene')).toHaveLength(2);
  expect(calls).not.toContain('SaveReplayBuffer');
  expect(obs.requests).toBe(1);
  expect(unexpected).toEqual([]);
});

async function mockGame(page: Page, fighters = false) {
  await page.addInitScript((fighters) => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1920;
      canvas.height = 1080;
      const ctx = canvas.getContext('2d')!;
      const icons = fighters
        ? await Promise.all(
            ['ness', 'peach'].map(async (slug) => {
              const icon = new Image();
              icon.src = `/characters/${slug}.png`;
              await icon.decode();
              return icon;
            }),
          )
        : [];
      ctx.imageSmoothingQuality = 'high';
      // Synthetic calibration marks at the stock and name positions, no footage.
      const paint = () => {
        ctx.fillStyle = '#111';
        ctx.fillRect(0, 0, 1920, 1080);
        if (document.body.dataset.paused) return;
        for (const side of [0, 1]) {
          const x = 472 + 740 * side;
          ctx.fillStyle = side ? 'blue' : 'red';
          ctx.fillRect(x + 83, 1001, 145, 4);
          const count = side ? Number(document.body.dataset.remaining ?? 3) : 3;
          for (let i = 0; i < count; i++) {
            if (icons[side]) {
              ctx.drawImage(icons[side], x + 4 + i * 26, 1038, 24, 24);
              continue;
            }
            ctx.fillStyle = '#28b42d';
            ctx.fillRect(x + 9 + i * 26, 1043, 14, 14);
            ctx.fillStyle = '#ff32e1';
            ctx.fillRect(x + 15 + i * 26, 1045, 5, 8);
          }
        }
      };
      const timer = setInterval(paint, 80);
      const stream = canvas.captureStream(12);
      stream.addEventListener('inactive', () => clearInterval(timer));
      return stream;
    };
  }, fighters);
}

for (const action of ['correct', 'confirm', 'stale'] as const)
  test(`unverified win in screen order · ${action}`, async ({ page }, info) => {
    const { overview, mutationResponses, submissions, unexpected } = await mockEvent(page, {
      role: 'admin',
    });
    const match = overview.matches.find((m) => m.status === 'playing')!;
    Object.assign(match, {
      score1: 1,
      score2: 0,
      progressRevision: 4,
      player1Name: 'East',
      player2Name: 'West',
    });
    Object.assign(overview, {
      broadcastSides: {
        [match.stationId!]: {
          matchId: match.id,
          player1Id: match.player1Id,
          player2Id: match.player2Id,
          matchRevision: match.revision,
          swapped: true,
          revision: 2,
        },
      },
    });
    const commands: unknown[] = [];
    mutationResponses.set('eventOps.capture', () => ({ ok: true }));
    mutationResponses.set('eventOps.live.command', (command) => {
      commands.push(command);
      Object.assign(match, { score2: 1, progressRevision: 5 });
      return {};
    });
    await mockGame(page);
    const dark = action === 'confirm';
    await page.addInitScript(
      (value) => localStorage.setItem('smashclub:theme', value),
      dark ? 'dark' : 'light',
    );
    await page.setViewportSize({ width: dark ? 1440 : 390, height: 900 });
    await page.goto(`${path}?station=${match.stationId}`);
    await page.getByText('Share tab or window').click();
    await expect(page.getByText('3 – 3 stocks')).toBeVisible({ timeout: 10000 });
    await page.getByRole('switch', { name: 'Send stats to overlay' }).click();
    await page.getByRole('switch', { name: 'Count game wins' }).click();
    for (const n of [2, 1, 0]) {
      await page.evaluate((n) => (document.body.dataset.remaining = String(n)), n);
      await expect(page.getByText(`3 – ${n} stocks`)).toBeVisible();
    }
    await expect(page.getByText(/Player sides were not confirmed/)).toBeVisible();
    expect(commands).toHaveLength(0);
    const confirm = page.getByRole('button', { name: 'Confirm win for West' });
    await expect(confirm).toBeEnabled();
    await page.screenshot({ path: info.outputPath('pending-win.png'), fullPage: true });
    if (action === 'stale') {
      Object.assign(match, { score2: 1, progressRevision: 5 });
      await expect(confirm).toHaveCount(0, { timeout: 12000 });
      expect(commands).toHaveLength(0);
      return;
    }
    if (action === 'confirm') {
      await confirm.press('Enter');
      await expect(confirm).toHaveCount(0);
      await expect(page.getByRole('switch', { name: 'Count game wins' })).not.toBeChecked();
    } else {
      await page.getByRole('button', { name: 'Correct live score' }).press('Enter');
      const left = page.getByRole('spinbutton').first();
      await expect(left).toHaveAccessibleName('West');
      await expect(left).toHaveValue('0');
      await page.getByRole('button', { name: 'Add a game to West' }).click();
      await page.getByRole('button', { name: 'Save live score' }).click();
    }
    await expect(page.getByText(/Live score updated/)).toBeVisible();
    await expect(page.getByText(/Player sides were not confirmed/)).toHaveCount(0);
    expect(commands).toHaveLength(1);
    expect(commands[0]).toMatchObject({
      command: {
        kind: 'progress',
        expectedProgressRevision: 4,
        score1: 1,
        score2: 1,
        capture: { stationId: match.stationId, sideRevision: 2 },
      },
    });
    expect(submissions).toHaveLength(0);
    expect(unexpected).toEqual([]);
  });

test('switching overlay presentation uses the latest event revision, independent of capture', async ({
  page,
}) => {
  const { overview, mutationResponses, unexpected } = await mockEvent(page, { role: 'admin' });
  const current = { mode: 'auto', revision: 3 };
  Object.assign(overview, { broadcastPresentation: current });
  const requests: unknown[] = [];
  mutationResponses.set('eventOps.setBroadcastPresentation', (input) => {
    requests.push(input);
    Object.assign(current, {
      mode: (input as { mode: string }).mode,
      revision: current.revision + 1,
    });
    return current;
  });
  await page.goto(path);
  for (const [name, mode] of [
    ['Intermission', 'progress'],
    ['Gameplay', 'gameplay'],
    ['Auto', 'auto'],
  ] as const) {
    const button = page.getByRole('button', { name, exact: true });
    await button.press('Enter');
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(requests.at(-1)).toEqual({
      planId: PLAN_ID,
      mode,
      expectedRevision: 2 + requests.length,
    });
  }
  expect(requests).toHaveLength(3);
  expect(unexpected).toEqual([]);
});

for (const theme of ['dark', 'light'] as const)
  for (const width of [390, 1440]) {
    test(`device highlight folder · ${theme} · ${width}`, async ({ page }, info) => {
      const { overview, unexpected } = await mockEvent(page, { role: 'admin' });
      const match = overview.matches.find((m) => m.status === 'playing')!;
      await mockGame(page);
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      // Exercise real browser file and video APIs. Only the OS chooser is substituted.
      await page.addInitScript(() => {
        Object.assign(window, {
          showDirectoryPicker: async ({ mode }: { mode: string }) => {
            if (mode !== 'readwrite') throw Error('Expected write access');
            if (document.body.dataset.deny)
              return {
                name: 'Read only',
                getFileHandle: async () => {
                  throw new DOMException('Access revoked', 'NotAllowedError');
                },
              };
            const root = await navigator.storage.getDirectory();
            return root.getDirectoryHandle('Club highlights', { create: true });
          },
        });
      });
      await page.goto(`${path}?station=${match.stationId}`);
      await page.getByText('Share tab or window').click();
      await expect(page.getByText('3 – 3 stocks')).toBeVisible({ timeout: 10000 });
      const region = page.getByRole('region', { name: 'Local recording' });
      const action = (name: string) => region.getByRole('button', { name, exact: true });
      await action('Choose folder').press('Enter');
      await expect(region.getByText(/Save clips to Club highlights/)).toBeVisible();
      await action('Start recording').click();
      await page.evaluate(() => {
        document.body.dataset.remaining = '2';
      });
      await expect(region.getByText(/Clip marked/)).toBeVisible({ timeout: 10000 });
      await action('Stop recording').click();
      await expect(region.getByText(/Saved clip to Club highlights/)).toBeVisible();
      await ready(page);
      await region.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.screenshot({ path: info.outputPath('clip-folder.png'), fullPage: true });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(
        (await new AxeBuilder({ page }).include('.capture-recording').analyze()).violations,
      ).toEqual([]);
      await action('Review').click();
      await expect
        .poll(() =>
          page.locator('.capture-review video').evaluate((v) => (v as HTMLVideoElement).videoWidth),
        )
        .toBe(1920);
      await page.keyboard.press('Escape');
      await action('Remove from tab').click();
      await page.getByRole('button', { name: 'Confirm', exact: true }).click();
      await expect(action('Review')).toHaveCount(0);
      const saved = await page.evaluate(async () => {
        const root = await navigator.storage.getDirectory();
        const dir = await root.getDirectoryHandle('Club highlights');
        const files = [];
        for await (const entry of dir.values()) {
          if (entry.kind === 'file') {
            const handle = await dir.getFileHandle(entry.name);
            files.push((await handle.getFile()).size);
          }
        }
        return files;
      });
      expect(saved).toHaveLength(1);
      expect(saved[0]).toBeGreaterThan(0);
      await page.evaluate(() => {
        document.body.dataset.deny = 'yes';
      });
      await action('Change folder').click();
      await expect(region.getByText(/Save clips to Read only/)).toBeVisible();
      await action('Start recording').click();
      await action('Keep clip').click();
      await expect(region.getByText('Recording 00:01')).toBeVisible();
      await action('Stop recording').click();
      await expect(region.getByText(/Couldn’t save a clip/)).toBeVisible();
      await expect(action('Download')).toBeEnabled();
      await action('Use tab only').click();
      expect(unexpected).toEqual([]);
    });
  }

for (const theme of ['dark', 'light'] as const) {
  test(`manual start · ${theme} · choose screen order and sync remaining stocks without tags`, async ({
    page,
  }, info) => {
    const { overview, mutationResponses, unexpected } = await mockEvent(page, { role: 'admin' });
    const match = overview.matches.find((m) => m.status === 'playing')!;
    Object.assign(match, {
      player1Name: 'West',
      player2Name: 'EastWithALongTournamentAlias',
      score1: 0,
      score2: 0,
    });
    const commands: unknown[] = [];
    mutationResponses.set('eventOps.capture', () => ({ ok: true }));
    mutationResponses.set('eventOps.live.command', (input) => {
      commands.push(input);
      Object.assign(overview, {
        broadcastSides: {
          [match.stationId!]: {
            matchId: match.id,
            player1Id: match.player1Id,
            player2Id: match.player2Id,
            matchRevision: match.revision,
            swapped: true,
            revision: 1,
          },
        },
      });
      return {};
    });
    await mockGame(page, true);
    await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
    await page.setViewportSize({ width: theme === 'dark' ? 1440 : 390, height: 900 });
    await page.goto(`${path}?station=${match.stationId}`);
    await page.evaluate(() => (document.body.dataset.remaining = '2'));
    await page.getByText('Share tab or window').click();
    await page.getByRole('switch', { name: 'Send stats to overlay' }).click();
    const open = page.getByRole('button', { name: 'Start game manually' });
    await open.focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Swap sides' }).click();
    await expect(page.locator('.capture-order strong').first()).toHaveText(
      'EastWithALongTournamentAlias',
    );
    await expect(page.getByRole('combobox', { name: /Right · West/ })).toContainText('2 stocks');
    await expect(page.getByRole('combobox', { name: /Left · East/ })).toContainText('3 stocks');
    await ready(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath('manual.png'), fullPage: true });
    expect(
      (await new AxeBuilder({ page }).include('.capture-desk').analyze()).violations.map((v) => [
        v.id,
        v.nodes.map((n) => [n.target, n.failureSummary]),
      ]),
    ).toEqual([]);
    await page.getByRole('button', { name: 'Start tracking' }).click();
    await expect(page.getByText('3 – 2 stocks')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm sides', exact: true }).click();
    await expect(page.getByText('Sides confirmed')).toBeVisible();
    await expect(page.getByText('Fighters · Ness / Peach')).toBeVisible({ timeout: 10000 });
    await page.evaluate(() => (document.body.dataset.paused = 'true'));
    await expect(page.getByText('Tracking paused')).toBeVisible({ timeout: 8000 });
    await page.screenshot({ path: info.outputPath('paused.png'), fullPage: true });
    await page.evaluate(() => delete document.body.dataset.paused);
    await expect(page.getByText('3 – 2 stocks')).toBeVisible();
    await expect(page.getByText('Sides confirmed')).toBeVisible();
    await expect(page.getByText('Fighters · Ness / Peach')).toBeVisible();
    await page.evaluate(() => (document.body.dataset.remaining = '1'));
    await expect(page.getByText('3 – 1 stocks')).toBeVisible();
    await page.getByText('Correct stocks').click();
    await page.screenshot({ path: info.outputPath('correct-stocks.png'), fullPage: true });
    await page.getByText('Save stocks').click();
    await expect(page.getByText('Sides confirmed')).toBeVisible();
    expect(commands).toEqual([
      expect.objectContaining({
        command: expect.objectContaining({ kind: 'broadcastSides', swapped: true }),
      }),
    ]);
    expect(unexpected).toEqual([]);
  });
}

for (const mode of ['display', 'device'] as const) {
  test(`local ${mode} video stays live across OBS scene changes and disconnects`, async ({
    page,
  }, info) => {
    const { overview, unexpected } = await mockEvent(page, { role: 'admin' });
    const pairing = overview.matches.find((m) => m.status === 'playing')!;
    const obs = await mockObs(page);
    await mockGame(page);
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => navigator.mediaDevices.getDisplayMedia();
    });
    await page.addInitScript(
      (value) => localStorage.setItem('smashclub:theme', value),
      mode === 'device' ? 'dark' : 'light',
    );
    await page.setViewportSize({ width: mode === 'device' ? 1440 : 390, height: 920 });
    await page.goto(`${path}?station=${pairing.stationId}`);
    if (mode === 'device') {
      await page.getByRole('combobox', { name: 'Game source' }).click();
      await page.getByRole('option', { name: 'Capture card or virtual camera' }).click();
      await page.getByText('Start video input').click();
    } else await page.getByText('Share tab or window').click();
    await page.getByRole('button', { name: 'OBS scenes and replays' }).click();
    expect(obs.requests).toBe(0);
    await page.getByLabel('OBS WebSocket password').fill('local-secret');
    await page.getByText('Connect to OBS').click();
    await page.getByRole('combobox', { name: 'After a win' }).click();
    await page.getByRole('option', { name: 'Game + camera · 50/50' }).click();
    await page.getByRole('combobox', { name: 'Split-screen scene' }).click();
    await page.getByRole('option', { name: 'Side by side' }).click();
    await expect(page.getByText('3 – 3 stocks')).toBeVisible({ timeout: 10000 });
    await ready(page);
    await page.screenshot({ path: info.outputPath('local-obs.png'), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(
      (await new AxeBuilder({ page }).include('.capture-desk').analyze()).violations.map(
        (v) => v.id,
      ),
    ).toEqual([]);
    await page.getByRole('switch', { name: /Save wins/ }).click();
    await page.getByText('Start OBS Replay Buffer').click();
    await expect(page.getByText(/Replay Buffer running/)).toBeVisible();
    await page.getByRole('switch', { name: 'Include highlights' }).click();
    await page.getByText('Enable OBS controls').click();
    await page.evaluate(() => (document.body.dataset.remaining = '2'));
    await expect.poll(() => obs.calls.filter((c) => c === 'SaveReplayBuffer').length).toBe(1);
    await page.getByText('Save OBS replay now').press('Enter');
    await expect.poll(() => obs.calls.filter((c) => c === 'SaveReplayBuffer').length).toBe(2);
    await expect(page.getByText(/2 replay requests accepted/)).toBeVisible();
    await page.screenshot({ path: info.outputPath('obs-buffer.png'), fullPage: true });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(
      (await new AxeBuilder({ page }).include('.capture-desk').analyze()).violations.map(
        (v) => v.id,
      ),
    ).toEqual([]);
    const download = page.waitForEvent('download');
    await page.getByText('Download timestamps').click();
    const file = await download;
    const text = await (await file.createReadStream()).toArray();
    expect(Buffer.concat(text).toString()).toMatch(
      /From input start[\s\S]*Z  \|  00:00:\d{2}\.\d+.*takes a stock[\s\S]*Manual OBS replay/,
    );
    await page.getByText('Show split screen for 4s').click();
    await expect.poll(() => obs.scene).toBe('Side by side');
    await page.getByText('Disconnect OBS').click();
    await expect.poll(() => obs.scene).toBe('Gameplay');
    await page.evaluate(() => (document.body.dataset.remaining = '1'));
    await expect(page.getByText('3 – 1 stocks')).toBeVisible();
    await page.reload();
    await expect(page.getByText('Download timestamps')).toBeVisible();
    expect(obs.calls).not.toContain('GetSourceScreenshot');
    expect(obs.calls).not.toContain('GetInputList');
    expect(unexpected).toEqual([]);
  });
}
