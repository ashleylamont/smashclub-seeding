import { expect, test, type Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import { rpcProcedures } from '../test-support/rpcBatch';
import { chooseOption } from '../test-support/controls';
import { ready } from './fixtures';
import type { PlayerData, PlayerDoublesMatch, PlayerEventView } from '../src/lib/apiTypes';
import type { trpc } from '../src/lib/trpc';

const playerId = 'ac184b5a-fba4-4bc9-9ee9-c1610d3c8373';
const recomputeId = '9c935fcc-1df1-4a9b-b2fc-733150e1bc4f';
type Impact = Awaited<ReturnType<typeof trpc.public.whrResultImpact.query>>;
type ImpactRequest = { playerId: string; setId: string; recomputeId: string };
const setIds = ['47ea5b38-8fb2-4690-9c2c-2652c3ba515e', '3acb2905-3434-4721-9a5f-5b5265b64255'];
const effect = {
  status: 'available' as const,
  effectPoints: 27.6,
  preNightSd: 110,
  firstNight: true,
  evidenceWeight: 1.5,
  gamesWeight: 0.25,
  forecast: null,
  forecastUnavailable: 'first_night' as const,
};
const forecastEffect = {
  ...effect,
  firstNight: false,
  forecast: { winProbability: 0.32, opponentSkill: 1740 },
  forecastUnavailable: null,
};
const nights = [
  {
    eventKey: '2025-07-31',
    played: true,
    preRating: 1608.6756,
    postRating: 1576.6215,
    postRd: 105,
    revisedRating: 1620,
    prePenalty: 0,
    postPenalty: 0,
  },
  {
    eventKey: '2026-08-25',
    played: false,
    preRating: 1620,
    postRating: 1634.0591,
    postRd: 109,
    revisedRating: 1640,
    prePenalty: 120,
    postPenalty: 120,
  },
  {
    eventKey: '2026-09-29',
    played: true,
    preRating: 1634.0591,
    postRating: 1659.753,
    postRd: 100,
    revisedRating: 1659.753,
    prePenalty: 120,
    postPenalty: 0,
  },
];

async function mockProfile(
  page: Page,
  impact?: (request: ImpactRequest) => Impact | undefined | Promise<Impact | undefined>,
  live?: Promise<string>,
  doublesMatches: PlayerDoublesMatch[] = [],
) {
  const profile = {
    recomputeId: impact ? recomputeId : undefined,
    player: {
      id: playerId,
      name: 'Returning Player With An Exceptionally Long Tournament Alias',
      companyCode: null,
      companyName: 'Smash Club',
      verified: false,
      characters: [],
    },
    rating: {
      rank: 7,
      league: 'Club',
      clubRating: 1659.753,
      skillRating: 1659.753,
      skillSd: 100,
      activityPenalty: 0,
      nextMissPenalty: 0,
      missedEvents: 0,
      attendanceStreak: 1,
      isProvisional: false,
      wins: 1,
      losses: 1,
      eventCount: 2,
      tournamentCount: 2,
      mainMatchCount: 2,
      rookieMatchCount: 0,
      matchCount: 2,
      uniqueOpponentCount: 2,
      rookieRatio: 0,
      sampleConfidence: 0.48,
      lastPlayedDate: '2026-09-29T08:30:00Z',
    },
    nights: structuredClone<PlayerData['nights']>(nights),
    events: nights
      .filter((night) => night.played)
      .map<PlayerEventView>((night, seq) => ({
        seq,
        isDecay: false,
        won: seq === 1,
        postRating: night.postRating,
        postRd: night.postRd,
        revisedRating: night.revisedRating,
        revisedSd: night.postRd,
        weight: seq === 0 ? 1 : 1.5,
        tournamentId: `bracket-${seq}`,
        tournamentName: `Singles bracket ${seq + 1}`,
        tournamentDate: `${night.eventKey}T08:30:00Z`,
        competitionFormat: 'singles',
        setId: setIds[seq],
        resultStage: seq === 0 ? 'group' : 'final',
        isRookie: false,
        opponentPlayerId: null,
        opponentName: 'Practice opponent',
      })),
    doublesResults: [] as PlayerData['doublesResults'],
    doublesMatches,
    characterSets: {
      [setIds[0]!]: {
        key: setIds[0]!,
        players: [
          { id: playerId, name: 'Returning Player With An Exceptionally Long Tournament Alias' },
        ],
        picks: [{ playerId, characters: ['fox', 'falco'] }],
      },
    },
  };
  for (const [index, doubles] of doublesMatches.entries())
    profile.events.push({
      ...profile.events[0]!,
      seq: profile.events.length + index,
      competitionFormat: 'doubles',
      won: doubles.won,
      weight: doubles.ratingWeight!,
      tournamentName: doubles.tournamentName,
      tournamentDate: doubles.tournamentDate!,
      setId: doubles.setId,
      resultStage: doubles.resultStage,
    });
  const requests: (ImpactRequest & { at: number })[] = [];
  let active = 0;
  let maxActive = 0;
  await page.route('**/api/**', async (route) => {
    const url = route.request().url();
    if (url.includes('/api/auth/')) return route.fulfill({ json: null });
    if (url.endsWith('/api/live'))
      return route.fulfill({
        contentType: 'text/event-stream',
        body: (await live) ?? ': fixture\n\n',
      });
    const { searchParams } = new URL(url);
    const batched = searchParams.has('batch');
    const input = JSON.parse(searchParams.get('input') ?? '{}');
    const results = await Promise.all(
      rpcProcedures(url).map(async (procedure, index) => {
        if (procedure === 'public.whrResultImpact') {
          const request: ImpactRequest = batched ? input[index] : input;
          requests.push({ ...request, at: performance.now() });
          maxActive = Math.max(maxActive, ++active);
          try {
            const data = await impact?.(request);
            return data
              ? { result: { data } }
              : {
                  error: {
                    message: 'Fixture connection error',
                    code: -32603,
                    data: { code: 'INTERNAL_SERVER_ERROR', httpStatus: 500 },
                  },
                };
          } finally {
            active--;
          }
        }
        expect(procedure).toBe('public.player');
        expect(batched ? input[index] : input).toEqual({ playerId, verifiedFits: true });
        return { result: { data: profile } };
      }),
    );
    await route.fulfill({ json: batched ? results : results[0] });
  });
  return { profile, requests, maxActive: () => maxActive };
}

for (const theme of ['dark', 'light'] as const) {
  for (const width of [320, 390, 1440]) {
    test(`profile opponents and results fit without sideways scrolling at ${width}px in ${theme}`, async ({
      page,
    }, testInfo) => {
      const longAlias = 'Opponent With An Exceptionally Long Tournament Alias';
      const shortOpponentId = '0a5e993f-2fea-4b82-9d59-7ea182608c08';
      const longOpponentId = '74bc3872-abef-4d5c-a506-ac96df8dbea9';
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      const { profile } = await mockProfile(page);
      Object.assign(profile.player, { autoMain: true, characters: ['fox'] });
      Object.assign(profile.events[1]!, {
        opponentName: longAlias,
        opponentPlayerId: longOpponentId,
        score: '2–1',
      });
      Object.assign(profile.events[0]!, {
        opponentName: 'Cam',
        opponentPlayerId: shortOpponentId,
        score: '0–2',
      });
      profile.events.push({
        ...profile.events[0]!,
        seq: 2,
        setId: 'a117a2c6-794c-4b8d-966e-57a9aa7e328a',
        tournamentName: 'Winter bracket',
        tournamentDate: '2026-10-15T08:30:00Z',
        opponentName: 'Daisy',
        opponentPlayerId: null,
        forfeit: true,
        score: null,
        weight: null,
      });
      await page.goto(`/players/${playerId}`);
      await expect(page.getByText('Most reported')).toBeVisible();
      await expect(page.getByRole('region', { name: 'Recent play' })).toContainText('Fox, Falco');
      const comparisons = page.locator('.profile-opponents').getByRole('link');
      await expect(comparisons).toHaveCount(2);
      await expect(comparisons.first()).toContainText(longAlias);
      await expect(comparisons.first()).toContainText('1–0');
      await expect(comparisons.last()).toContainText('0–1');
      const comparison = new URL((await comparisons.first().getAttribute('href'))!, page.url());
      expect(comparison.pathname).toBe('/head-to-head');
      expect(comparison.searchParams.get('first')).toBe(playerId);
      expect(comparison.searchParams.get('second')).toBe(longOpponentId);
      const log = page.getByRole('region', { name: 'Match results' });
      await expect(log.getByRole('columnheader')).toHaveText([
        'Date',
        'Event',
        'Stage',
        'Opponent',
        'Result',
        'Evidence',
      ]);
      await ready(page);
      await log.evaluate((element) => element.scrollIntoView({ block: 'start' }));
      for (const [name, outcome] of [
        [longAlias, 'W · 2–1'],
        ['Cam', 'L · 0–2'],
        ['Daisy', 'L · Forfeit'],
      ]) {
        const row = log.getByRole('row').filter({ hasText: name });
        for (const text of [name, outcome]) {
          const label = row.getByText(text, { exact: true });
          await expect(label).toBeInViewport({ ratio: 0.99 });
          const bounds = await label.evaluate((element) => {
            const region = element.closest('[role="region"]')!.getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(element);
            const lines = Array.from(range.getClientRects());
            return {
              lineCount: new Set(lines.map((line) => Math.round(line.top))).size,
              fits: lines.every((line) => line.left >= region.left && line.right <= region.right),
            };
          });
          expect(bounds.fits, text).toBe(true);
          if (text === longAlias && width < 1440) {
            expect(bounds.lineCount).toBeGreaterThan(1);
          } else {
            expect(bounds.lineCount, text).toBe(1);
          }
        }
      }
      expect(await log.evaluate((element) => element.scrollLeft)).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await page.screenshot({ path: testInfo.outputPath('profile-match-log.png'), fullPage: true });
      await log.screenshot({ path: testInfo.outputPath('match-log.png') });
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations,
      ).toEqual([]);

      await log.focus();
      await page.keyboard.press('Tab');
      const opponent = log.getByRole('link', { name: longAlias });
      await expect(opponent).toBeFocused();
      await expect(opponent).toHaveAttribute('href', `/players/${longOpponentId}`);
      await page.keyboard.press('Tab');
      await expect(log.getByRole('link', { name: 'Cam' })).toBeFocused();
      expect(await log.evaluate((element) => element.scrollLeft)).toBe(0);
    });
  }
}

for (const theme of ['dark', 'light'] as const) {
  for (const width of [390, 1440]) {
    test(`return-night WHR breakdown at ${width}px in ${theme} mode`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await mockProfile(page);
      await page.goto(`/players/${playerId}`);
      const breakdown = page.getByRole('region', { name: 'Rating changes by night' });
      await expect(breakdown).toContainText('1634.1 → 1659.8');
      await expect(breakdown).toContainText('+25.7');
      await expect(breakdown).toContainText('+57.4');
      await expect(breakdown).toContainText('120 → 0');
      await expect(page.getByRole('heading', { name: 'Match log (2 sets)' })).toBeVisible();
      const reported = page.getByRole('list', { name: 'Reported characters' });
      await expect(reported).toContainText('Fox, Falco');
      await expect(page.getByRole('button', { name: 'Report characters played' })).toHaveCount(0);
      await ready(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(overflow).toBe(0);
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations,
      ).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath('night-return.png'), fullPage: true });
      await reported.evaluate((element) => element.scrollIntoView({ inline: 'nearest' }));
      await page.getByRole('region', { name: 'Match results' }).screenshot({
        path: testInfo.outputPath('match-log-characters.png'),
      });

      const picker = breakdown.getByRole('combobox', { name: 'Rating night' });
      await picker.focus();
      await picker.press('Enter');
      await expect(page.getByRole('option', { selected: true })).toBeFocused();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: '25 Aug 2026' })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(picker).toBeFocused();
      await expect(breakdown).toContainText('No rated sets for this player');
      await expect(breakdown).toContainText('Revision from other sets');
      await expect(breakdown).toContainText('+14.1');
      await expect(breakdown).not.toContainText('Revision while away');
      await expect(page.getByRole('heading', { name: 'Match log (2 sets)' })).toBeVisible();
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: testInfo.outputPath('night-missed.png'), fullPage: true });

      const plot = page.locator('.rating-chart .night-selection');
      await plot.click({ position: { x: 5, y: 30 } });
      await expect(picker).toHaveAttribute('data-value', '2025-07-31');
      await expect(breakdown).toContainText('1608.7 → 1576.6');
      await expect(breakdown).toContainText('−32.1');
    });
  }
}

for (const theme of ['dark', 'light'] as const) {
  for (const width of [390, 1440]) {
    test(`unavailable WHR fits retain known values at ${width}px in ${theme} mode`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      const { profile } = await mockProfile(page);
      const [first, missed, latest] = profile.nights;
      first!.postRating = first!.postRd = null;
      missed!.preRating = missed!.postRating = missed!.postRd = null;
      latest!.preRating = null;
      await page.goto(`/players/${playerId}`);

      const breakdown = page.getByRole('region', { name: 'Rating changes by night' });
      await expect(breakdown).toContainText('Unavailable → 1659.8');
      await expect(breakdown).toContainText('120 → 0');
      const change = breakdown.locator('.rating-night-values > div').filter({
        has: page.getByText('This night’s results', { exact: true }),
      });
      await expect(change.getByRole('definition')).toHaveText('Unavailable');
      await expect(breakdown).toContainText('Revision while away');

      const chart = page.locator('.rating-chart');
      await expect(chart).toContainText('Gaps show unavailable night estimates.');
      const plot = chart.getByRole('application');
      await plot.focus();
      await expect(chart.getByText('Night estimate unavailable.')).toBeVisible();
      await expect(chart.getByText('now revised to 1620')).toBeVisible();
      await ready(page);
      await chart.screenshot({ path: testInfo.outputPath('unavailable-history-gap.png') });
      await plot.press('ArrowRight');
      await expect(chart.getByText('No rated sets', { exact: false })).toBeVisible();
      await plot.press('ArrowRight');
      await expect(chart.getByText('1660 ± 100')).toBeVisible();
      await chart.screenshot({ path: testInfo.outputPath('unavailable-history-chart.png') });
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({
        path: testInfo.outputPath('unavailable-history.png'),
        fullPage: true,
      });

      const picker = breakdown.getByRole('combobox', { name: 'Rating night' });
      await picker.focus();
      await picker.press('Enter');
      await expect(page.getByRole('option', { selected: true })).toBeFocused();
      await page.keyboard.press('End');
      await expect(page.getByRole('option', { name: '31 July 2025', exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(picker).toBeFocused();
      await expect(breakdown).toContainText('1608.7 → Unavailable');
      await expect(page.getByRole('heading', { name: 'Match log (2 sets)' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations,
      ).toEqual([]);
      await breakdown.screenshot({ path: testInfo.outputPath('unavailable-night.png') });
    });
  }
}

function addRatedEvents(
  profile: Awaited<ReturnType<typeof mockProfile>>['profile'],
  count: number,
) {
  for (let seq = profile.events.length; seq < count; seq++) {
    profile.events.push({
      ...profile.events[0]!,
      seq,
      setId: `b9c935fc-1df1-4a9b-b2fc-${String(seq).padStart(12, '0')}`,
      tournamentId: `bracket-${seq}`,
      tournamentName: `Singles bracket ${seq + 1}`,
      tournamentDate: profile.events[1]!.tournamentDate,
      resultStage: seq % 2 === 0 ? 'group' : 'final',
    });
  }
  Object.assign(profile.rating, {
    losses: count - 1,
    matchCount: count,
    mainMatchCount: count,
    tournamentCount: count,
  });
}

for (const theme of ['dark', 'light'] as const) {
  for (const width of [390, 1440]) {
    test(`WHR result impact is inline at ${width}px in ${theme} mode`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      const fixture = await mockProfile(page, ({ setId }) => {
        if (setId === setIds[1])
          return { ...forecastEffect, forecast: { winProbability: 0.12, opponentSkill: 1740 } };
        if (setId === setIds[0]) return { ...effect, effectPoints: -0.8 };
        if (setId.endsWith('000000000003'))
          return { ...forecastEffect, forecast: { winProbability: 0.004, opponentSkill: 1980 } };
        return {
          ...effect,
          firstNight: false,
          forecastUnavailable: 'disconnected',
          effectPoints: -22.1,
        };
      });
      addRatedEvents(fixture.profile, 4);
      await page.goto(`/players/${playerId}`);
      const log = page.getByRole('region', { name: 'Match results' });
      await log.scrollIntoViewIfNeeded();
      await expect(log.getByRole('row', { name: /Singles bracket 2/ })).toContainText(
        'WHR ≈+30 pts',
      );
      await expect(log.getByRole('row', { name: /Singles bracket 1/ })).toContainText(
        'WHR <5 pts lower',
      );
      await expect(log.getByRole('row', { name: /Singles bracket 3/ })).toContainText(
        'WHR ≈−20 pts',
      );
      const recent = log.getByRole('row', { name: /Singles bracket 2/ });
      await expect(recent).toContainText('WHR pre-night · 12% to win');
      await expect(log.getByRole('row', { name: /Singles bracket 4/ })).toContainText(
        'WHR pre-night · <1% to win',
      );
      await expect(recent).toContainText('Less likely result');
      await expect(recent).toContainText('1.5 units');
      await expect(recent).toContainText('Margin weight 0.25');
      await expect(log.getByRole('row', { name: /Singles bracket 1/ })).toContainText(
        'First rated night',
      );
      await expect(log.getByRole('row', { name: /Singles bracket 3/ })).toContainText(
        'Separate rated groups',
      );
      await expect(log.getByRole('row', { name: /Singles bracket 3/ })).toContainText(
        'Pre-night odds unavailable',
      );
      await expect(log.getByRole('columnheader', { name: 'Evidence' })).toHaveCount(1);
      const explanation = page.getByRole('button', { name: 'How WHR estimates work' });
      const priorEvidence = page.getByText(/The latest published WHR run reconstructs/);
      await expect(explanation).toHaveAttribute('aria-expanded', 'false');
      await expect(priorEvidence).toBeHidden();
      await explanation.focus();
      await explanation.press('Enter');
      await expect(explanation).toBeFocused();
      await expect(explanation).toHaveAttribute('aria-expanded', 'true');
      await expect(priorEvidence).toContainText(
        'earlier rated sets and accounts for player uncertainty',
      );
      await expect(
        page.getByText(/Every player in the set needs an earlier rated match/),
      ).toContainText('no chain of earlier rated opponents connects all the players');
      await expect(
        page.getByText(/up to two units total\. Evidence units weight the WHR fit/),
      ).toBeVisible();
      await ready(page);
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations,
      ).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await page.evaluate(() => scrollTo(0, 0));
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
      await page.screenshot({
        path: testInfo.outputPath('whr-forecast-explanation.png'),
        fullPage: true,
      });
      await explanation.press('Enter');
      await expect(priorEvidence).toBeHidden();
      await expect(page.getByText(/estimates are approximate and don’t add up/)).toBeVisible();
      await expect(page.getByRole('button', { name: /WHR impact/ })).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await log.focus();
      await expect(log).toBeFocused();
      if (width === 390) {
        expect(await log.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
      }
      expect(fixture.requests.map(({ setId }) => setId).sort()).toEqual(
        fixture.profile.events.map(({ setId }) => setId).sort(),
      );
      await ready(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations,
      ).toEqual([]);
      await page.locator('.match-history').screenshot({
        path: testInfo.outputPath('whr-inline-match-log.png'),
      });
      await page.evaluate(() => scrollTo(0, 0));
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
      await ready(page);
      await page.screenshot({
        path: testInfo.outputPath('whr-inline-profile.png'),
        fullPage: true,
      });
    });
  }
}

test('the WHR queue waits for visible rows, paces requests and retains estimates through filtering', async ({
  page,
}) => {
  let releaseFirst!: () => void;
  const firstRequest = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let started = false;
  const fixture = await mockProfile(page, async () => {
    if (!started) {
      started = true;
      await firstRequest;
    }
    return effect;
  });
  addRatedEvents(fixture.profile, 30);
  fixture.profile.events.push({
    ...fixture.profile.events[0]!,
    seq: 30,
    isDecay: true,
    tournamentName: 'Away night',
  });
  const log = page.getByRole('region', { name: 'Match results' });
  const first = log.getByRole('row', { name: /Singles bracket 30/ });
  const oldestPool = log.getByRole('row', { name: /Singles bracket 1 / });
  const filter = page.getByRole('combobox', { name: 'Filter match history by stage' });
  try {
    await page.goto(`/players/${playerId}`);
    await expect(first).not.toBeInViewport();
    await ready(page);
    expect(fixture.requests).toHaveLength(0);
    await log.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await expect(first).toContainText('WHR Estimating…');
    await expect(log.getByRole('row', { name: /Away night/ })).not.toContainText('WHR');
    await page.waitForTimeout(600);
    expect(fixture.requests).toHaveLength(1);
    const firstSetId = fixture.requests[0]!.setId;
    expect(firstSetId).toBe(fixture.profile.events[29]!.setId);
    expect(fixture.requests.some(({ setId }) => setId === setIds[0])).toBe(false);

    await chooseOption(filter, 'group');
    await expect(first).toHaveCount(0);
    releaseFirst();
    await expect.poll(() => fixture.requests.length).toBeGreaterThanOrEqual(4);
    const poolSets = new Set(
      fixture.profile.events
        .filter((event) => event.resultStage === 'group')
        .map((event) => event.setId),
    );
    expect(fixture.requests.slice(1).every(({ setId }) => poolSets.has(setId))).toBe(true);
    for (const [index, request] of fixture.requests.slice(1).entries())
      expect(request.at - fixture.requests[index]!.at).toBeGreaterThanOrEqual(460);
    expect(fixture.maxActive()).toBe(1);

    await expect(oldestPool).not.toBeInViewport();
    expect(fixture.requests.some(({ setId }) => setId === setIds[0])).toBe(false);
    await oldestPool.scrollIntoViewIfNeeded();
    await expect(oldestPool).toBeInViewport();
    // The rest of this viewport is also eligible and runs at two starts per second.
    await expect(oldestPool).toContainText('WHR ≈+30 pts', { timeout: 9000 });
    expect(fixture.requests.filter(({ setId }) => setId === setIds[0])).toHaveLength(1);
    await chooseOption(filter, 'all');
    await expect(first).toContainText('WHR ≈+30 pts');
    expect(fixture.requests.filter(({ setId }) => setId === firstSetId)).toHaveLength(1);
  } finally {
    releaseFirst();
  }
});

for (const theme of ['dark', 'light'] as const) {
  for (const width of [390, 1440]) {
    test(`a corrected match keeps its score while WHR evidence is pending at ${width}px in ${theme}`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      const fixture = await mockProfile(page, () => forecastEffect);
      Object.assign(fixture.profile.events[1]!, {
        score: '3–2',
        weight: null,
        evidenceUnavailable: 'history_changed',
      });
      await page.goto(`/players/${playerId}`);
      const log = page.getByRole('region', { name: 'Match results' });
      const corrected = log.getByRole('row', { name: /Singles bracket 2/ });
      await corrected.scrollIntoViewIfNeeded();
      await expect(corrected).toContainText('W · 3–2');
      await expect(corrected).toContainText('Awaiting recompute');
      await expect(corrected.getByText(/\bunits?\b/)).toHaveCount(0);
      await expect(log.getByRole('row', { name: /Singles bracket 1/ })).toContainText('1 unit');
      expect(fixture.requests.map(({ setId }) => setId)).not.toContain(setIds[1]);

      await log.focus();
      await expect(log).toBeFocused();
      if (width === 390) {
        await expect(corrected.getByText('W · 3–2')).toBeInViewport();
        expect(await log.evaluate((element) => element.scrollLeft)).toBe(0);
      }
      await ready(page);
      await expect(corrected.getByText('Awaiting recompute')).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations,
      ).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath('corrected-score-evidence.png') });
    });
  }
}

test('WHR impact distinguishes busy, changed history, small effects and load failure inline', async ({
  page,
}) => {
  const fixture = await mockProfile(page, ({ setId }) => {
    if (setId === setIds[0]) return { status: 'unavailable', reason: 'busy' };
    if (setId === setIds[1]) return { status: 'unavailable', reason: 'history_changed' };
    if (setId === fixture.profile.events[2]!.setId) return undefined;
    return { ...effect, effectPoints: 0.003 };
  });
  addRatedEvents(fixture.profile, 4);
  await page.goto(`/players/${playerId}`);
  const log = page.getByRole('region', { name: 'Match results' });
  await log.scrollIntoViewIfNeeded();
  for (const [bracket, label] of [
    [1, 'WHR Temporarily unavailable'],
    [2, 'WHR Awaiting recompute'],
    [3, 'WHR Unavailable'],
    [4, 'WHR Little change'],
  ] as const)
    await expect(
      log.getByRole('row', { name: new RegExp(`Singles bracket ${bracket}`) }),
    ).toContainText(label);
  expect(fixture.requests).toHaveLength(4);
});

test('a stale WHR run clears prior estimates and waits for the refreshed profile', async ({
  page,
}) => {
  const newRun = 'a9c935fc-1df1-4a9b-b2fc-733150e1bc4f';
  let notifyRecompute!: (body: string) => void;
  const live = new Promise<string>((resolve) => {
    notifyRecompute = resolve;
  });
  const fixture = await mockProfile(
    page,
    (request) => {
      if (request.recomputeId === newRun) return { ...effect, effectPoints: -19 };
      return request.setId === setIds[0]
        ? { status: 'unavailable', reason: 'stale_run' }
        : forecastEffect;
    },
    live,
  );
  try {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto(`/players/${playerId}`);
    const log = page.getByRole('region', { name: 'Match results' });
    await log.scrollIntoViewIfNeeded();
    const recent = log.getByRole('row', { name: /Singles bracket 2/ });
    await expect(recent).toContainText('32% to win');
    await expect(recent).toContainText('WHR Refresh profile');
    await expect(recent).not.toContainText('32% to win');
    expect(fixture.requests.map(({ recomputeId }) => recomputeId)).toEqual([
      recomputeId,
      recomputeId,
    ]);
    await log.focus();
    const scrollY = await page.evaluate(() => window.scrollY);
    expect(scrollY).toBeGreaterThan(0);
    fixture.profile.recomputeId = newRun;
    notifyRecompute('event: recompute_completed\ndata: {}\n\n');
    await expect(recent).toContainText('WHR ≈−20 pts');
    await expect(recent).not.toContainText('WHR ≈+30 pts');
    expect(fixture.requests.at(-1)?.recomputeId).toBe(newRun);
    await expect(log).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
  } finally {
    notifyRecompute(': fixture\n\n');
  }
});

test('a live recompute aborts the previous estimate and preserves the focused desktop scroll', async ({
  page,
}) => {
  const newRun = 'a9c935fc-1df1-4a9b-b2fc-733150e1bc4f';
  let notifyRecompute!: (body: string) => void;
  let releaseOldRequest!: () => void;
  const live = new Promise<string>((resolve) => {
    notifyRecompute = resolve;
  });
  const oldRequest = new Promise<void>((resolve) => {
    releaseOldRequest = resolve;
  });
  const fixture = await mockProfile(
    page,
    async ({ recomputeId: run }) => {
      if (run === newRun) return { ...effect, effectPoints: -19 };
      await oldRequest;
      return effect;
    },
    live,
  );
  addRatedEvents(fixture.profile, 30);
  try {
    await page.goto(`/players/${playerId}`);
    const log = page.getByRole('region', { name: 'Match results' });
    await log.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await expect(log.getByText('WHR Estimating…')).toBeVisible();
    await log.focus();
    const scrollTop = await log.evaluate((element) => {
      element.scrollTop = 160;
      return element.scrollTop;
    });
    expect(scrollTop).toBeGreaterThan(0);
    const visibleRow = log.getByRole('row', { name: /Singles bracket 25/ });
    await expect(visibleRow).toBeInViewport({ ratio: 0.75 });
    const aborted = page.waitForEvent('requestfailed', {
      predicate: (request) =>
        request.url().includes('whrResultImpact') && request.url().includes(recomputeId),
    });
    fixture.profile.recomputeId = newRun;
    notifyRecompute('event: recompute_completed\ndata: {}\n\n');
    await aborted;
    releaseOldRequest();
    await expect(visibleRow.getByText('WHR ≈−20 pts')).toBeInViewport();
    await expect(log.getByText('WHR ≈+30 pts')).toHaveCount(0);
    await expect(log).toBeFocused();
    expect(await log.evaluate((element) => element.scrollTop)).toBe(scrollTop);
  } finally {
    releaseOldRequest();
    notifyRecompute(': fixture\n\n');
  }
});

for (const [width, theme] of [
  [390, 'dark'],
  [1440, 'light'],
] as const) {
  test(`${width}px ${theme} player history interleaves marked doubles results`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
    const mock = await mockProfile(page, () => effect, undefined, [
      {
        format: 'doubles',
        setId: 'doubles-played-set',
        resultStage: 'group',
        tournamentName: 'Tech In Place 13',
        tournamentSlug: 'tip13-doubles',
        tournamentDate: '2026-11-10T07:00:00Z',
        teammateName: 'A teammate with a particularly long public alias',
        opponentName: 'Opponent One / Opponent Two with a long alias',
        won: true,
        score: '2–1',
        forfeit: false,
        ratingWeight: 1.5,
      },
    ]);
    Object.assign(mock.profile.events[0]!, { score: '1–3' });
    mock.profile.doublesResults = [
      {
        tournamentId: 'tip13-consolation',
        slug: 'tip13-consolation',
        name: 'Tech In Place 13 Open Consolation',
        pairName: 'A team with two long public aliases',
        place: 5,
        eventDate: '2026-11-10T07:00:00Z',
      },
    ];
    await page.goto(`/players/${playerId}`);
    const log = page.getByRole('region', { name: 'Match results' });
    await expect(log.getByRole('row').nth(1)).toContainText('Doubles');
    await expect(log.getByText('L · 1–3', { exact: true })).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Doubles results' }).getByRole('link'),
    ).toHaveAttribute('href', '/events/tip13-consolation');
    const row = log.getByRole('row', { name: /Tech In Place 13/ });
    await expect(row).toContainText('With A teammate');
    await expect(row).toContainText('Opponent One / Opponent Two');
    await expect(row).toContainText('W · 2–1');
    await expect(row).toHaveCount(1);
    await expect(row).toHaveAttribute('data-whr-set-id', 'doubles-played-set');
    await expect(row).toContainText('1.5 units');
    await expect(row.getByRole('link')).toHaveAttribute('href', '/events/tip13-doubles');
    const stage = page.getByRole('combobox', { name: 'Filter match history by stage' });
    await chooseOption(stage, 'final');
    await expect(row).toHaveCount(0);
    await chooseOption(stage, 'all');
    await expect(row).toBeVisible();
    await ready(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect((await new AxeBuilder({ page }).include('.match-history').analyze()).violations).toEqual(
      [],
    );
    await page
      .locator('.match-history')
      .screenshot({ path: testInfo.outputPath('doubles-match-log.png') });
    await expect
      .poll(() => mock.requests.some(({ setId }) => setId === 'doubles-played-set'))
      .toBe(true);
  });
}

for (const [timezoneId, width, theme] of [
  ['Pacific/Auckland', 390, 'dark'],
  ['Pacific/Auckland', 1440, 'light'],
  ['Australia/Sydney', 390, 'light'],
  ['Pacific/Honolulu', 1440, 'dark'],
] as const) {
  test.describe(`rated-night dates in ${timezoneId} at ${width}px in ${theme}`, () => {
    test.use({ timezoneId, colorScheme: theme, viewport: { width, height: 900 } });

    test('show the same calendar dates in the chart and night picker', async ({ page }, info) => {
      const { profile } = await mockProfile(page);
      const dates = ['2026-01-01', '2026-01-08', '2026-01-15'];
      profile.nights = profile.nights.map((night, index) => ({
        ...night,
        eventKey: dates[index]!,
      }));
      const playedNights = profile.nights.filter(({ played }) => played);
      profile.events = profile.events.map((event, index) => ({
        ...event,
        tournamentDate: `${playedNights[index]!.eventKey}T08:30:00Z`,
      }));
      profile.rating.lastPlayedDate = '2026-01-15T08:30:00Z';
      await page.goto(`/players/${playerId}`);
      const chart = page.locator('.rating-chart');
      const plot = chart.getByRole('application');
      const tooltip = chart.locator('.custom-tooltip');
      await plot.focus();
      await expect(tooltip.getByText('1 Jan 2026', { exact: true })).toBeVisible();
      await plot.press('ArrowRight');
      await expect(tooltip.getByText('8 Jan 2026 · No rated sets', { exact: true })).toBeVisible();
      await expect(plot).toBeFocused();
      await ready(page);
      await chart.screenshot({ path: info.outputPath('missed-night-chart.png') });

      const breakdown = page.getByRole('region', { name: 'Rating changes by night' });
      const picker = breakdown.getByRole('combobox', { name: 'Rating night' });
      await expect(picker).toContainText('15 Jan 2026');
      await picker.press('Enter');
      await expect(page.getByRole('option', { name: '15 Jan 2026', exact: true })).toBeFocused();
      await expect(page.getByRole('option', { name: '1 Jan 2026', exact: true })).toBeVisible();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('option', { name: '8 Jan 2026', exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(picker).toBeFocused();
      await expect(picker).toContainText('8 Jan 2026');
      await expect(breakdown).toContainText('No rated sets for this player on this night.');

      if (timezoneId === 'Pacific/Honolulu') {
        const results = page.getByRole('region', { name: 'Match results' });
        await expect(results.getByRole('cell', { name: '31 Dec 2025' })).toBeVisible();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await page.evaluate(() => scrollTo(0, 0));
      await page.screenshot({ path: info.outputPath('profile-rated-night.png'), fullPage: true });
    });
  });
}
