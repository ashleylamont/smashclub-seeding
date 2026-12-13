import { AxeBuilder } from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import type { LeaderboardData, PlayerData } from '../src/lib/apiTypes';
import { chooseOption } from '../test-support/controls';
import { mockEvent, ready } from './fixtures';

const recomputeId = '40000000-0000-4000-8000-000000000001';
const currentNight = '2026-09-29';
const playedNight = '2026-09-24';
const alex = {
  playerId: '40000000-0000-4000-8000-000000000011',
  name: 'Alex with a long tournament alias from Western Sydney',
  rank: 2,
  lastPlayedDate: playedNight,
  eventCount: 1,
};
const players = [
  {
    playerId: '40000000-0000-4000-8000-000000000010',
    name: 'Long-absent leader',
    rank: 1,
    lastPlayedDate: '2025-01-01',
    eventCount: 5,
  },
  alex,
  {
    playerId: '40000000-0000-4000-8000-000000000012',
    name: 'Cam',
    rank: 3,
    lastPlayedDate: currentNight,
    eventCount: 10,
  },
];

async function mockRankingsAndProfile(page: Page, anchored: boolean) {
  await page.clock.setFixedTime(new Date('2026-10-06T12:00:00Z'));
  const fixture = await mockEvent(page);
  const skill = anchored ? 1553 : 1651;
  const clubRating = skill - 20;
  const board: LeaderboardData = {
    computedAt: '2026-09-29T10:00:00Z',
    model: 'whr',
    eventCount: 10,
    rows: players.map((player) => {
      const playerSkill = player.rank === 1 ? 1720 : player.rank === 2 ? skill : 1470;
      const activityPenalty = player.rank === 2 ? 20 : 0;
      return {
        ...player,
        previousRank: player.rank,
        rankDelta: 0,
        league: 'Club',
        skillRating: playerSkill,
        skillSd: 90,
        conservativeRating: playerSkill - 180,
        clubRating: playerSkill - activityPenalty,
        activityPenalty,
        nextMissPenalty: 20,
        missedEvents: player.rank === 2 ? 2 : 0,
        attendanceStreak: 0,
        isProvisional: player.rank === 2 && anchored,
        rating: player.rank === 2 ? 1651 : playerSkill,
        rd: 90,
        effectiveRd: 90,
        wins: player.rank === 2 ? 1 : 13,
        losses: player.rank === 2 ? 1 : 9,
        matchCount: player.rank === 2 ? 2 : 22,
        tournamentCount: player.eventCount,
        sampleConfidence: 0.48,
        rookieRatio: player.rank === 2 && anchored ? 1 : 0,
        companyCode: player.rank === 3 ? 'SYD' : null,
        companyName: player.rank === 3 ? 'Sydney' : null,
        verified: false,
        characters: [],
      };
    }),
    activityPolicy: { graceEvents: 1, penaltyPerEvent: 20, penaltyCap: 100 },
  };
  fixture.responses['public.leaderboard'] = board;
  fixture.responses['public.ratingHistory'] = { players: [], events: [] };
  fixture.responses['public.tournaments'] = [];
  fixture.responses['eventOps.publicEvents'] = [];
  const profile = {
    player: {
      id: alex.playerId,
      name: alex.name,
      companyCode: null,
      companyName: null,
      verified: false,
      characters: [],
    },
    rating: {
      ...board.rows[1]!,
      id: '40000000-0000-4000-8000-000000000004',
      recomputeId,
      vol: 0,
      effectiveRating: skill,
      mainMatchCount: anchored ? 0 : 2,
      rookieMatchCount: anchored ? 2 : 0,
      uniqueOpponentCount: 2,
      bridgeOpponentCount: anchored ? 0 : 2,
      isolationFactor: anchored ? 1 : 0,
    },
    model: 'whr',
    ratingScope: 'night',
    recomputeId,
    nights: [
      {
        eventKey: playedNight,
        played: true,
        preRating: 1627,
        postRating: 1651,
        postRd: 90,
        revisedRating: 1651,
        prePenalty: 0,
        postPenalty: 0,
      },
      ...['2026-09-26', currentNight].map((eventKey, index) => ({
        eventKey,
        played: false,
        preRating: 1651,
        postRating: 1651,
        postRd: 90,
        revisedRating: 1651,
        prePenalty: 0,
        postPenalty: index === 0 ? 0 : 20,
      })),
    ],
    events: [true, false].map((won, seq) => ({
      seq,
      isDecay: false,
      won,
      postRating: 1651,
      postRd: 90,
      revisedRating: 1651,
      revisedSd: 90,
      weight: 1,
      tournamentId: 'rankings-test-event',
      tournamentName: 'Club night',
      tournamentDate: `${playedNight}T08:00:00Z`,
      competitionFormat: 'singles',
      setId: null,
      resultStage: 'group',
      isRookie: anchored,
      opponentPlayerId: null,
      opponentName: seq === 0 ? 'Player A' : 'Player B',
    })),
    doublesMatches: [],
    doublesResults: [],
  } satisfies PlayerData;
  fixture.responses['public.player'] = profile;
  return { skill, clubRating, board, profile, unexpected: fixture.unexpected };
}

// Rounded values from converged synthetic fits with the default rating settings.
const provisionalProfiles = [
  {
    label: 'one main-bracket set',
    mainSets: 1,
    rookieSets: 0,
    skill: 1425,
    sd: 183,
    confidence: 0.12,
  },
  { label: '49 rookie sets', mainSets: 0, rookieSets: 49, skill: 2005, sd: 108, confidence: 0.48 },
];

for (const width of [320, 390, 1440]) {
  for (const theme of ['dark', 'light'] as const) {
    test(`confidence replaces provisional labels at ${width}px in ${theme}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
      const { board: data, unexpected } = await mockRankingsAndProfile(page, true);
      data.rows[0]!.lastPlayedDate = currentNight;
      data.rows[2]!.isProvisional = true;
      await page.goto('/');
      const board = page.locator('.board');
      const established = board.getByRole('link', { name: /^Long-absent leader,/i });
      const longAlias = board.getByRole('link', { name: /^Alex with a long tournament alias/i });
      const shortAlias = board.getByRole('link', { name: /^Cam,/i });
      await expect(board.getByRole('listitem')).toHaveCount(3);
      await ready(page);
      await page.screenshot({ fullPage: true, path: info.outputPath('provisional-rankings.png') });
      await board.getByRole('list').scrollIntoViewIfNeeded();

      await expect(longAlias.getByTitle(/^Provisional/)).toHaveCount(0);
      await expect(longAlias).toHaveAccessibleDescription(/48% confidence/);
      await expect(longAlias.locator('.identity-league')).toBeVisible();
      await expect(shortAlias.getByTitle(/^Provisional/)).toHaveCount(0);
      await expect(shortAlias).toHaveAccessibleDescription(/48% confidence/);
      await expect(shortAlias.locator('.identity-league')).toBeVisible();
      await expect(established.getByTitle(/^Provisional/)).toHaveCount(0);
      await expect(established).not.toHaveAccessibleName(/provisional/i);
      await expect
        .soft(longAlias)
        .toHaveAccessibleName(
          /Alex with a long tournament alias from Western Sydney,.*Club, club rating 1533, 20 docked for 2 missed club nights.*1 won, 1 lost, recent form/i,
        );
      await expect.soft(shortAlias).not.toHaveAccessibleName(/provisional/i);
      await established.focus();
      await page.keyboard.press('Tab');
      if (width <= 720) {
        await expect(
          board.getByRole('button', { name: /Preview Long-absent leader/i }),
        ).toBeFocused();
        await page.keyboard.press('Tab');
      } else {
        await expect(board.getByRole('button', { name: /^Preview / })).toHaveCount(0);
      }
      await expect(longAlias).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations,
      ).toEqual([]);
      expect(unexpected).toEqual([]);
    });
  }
}

for (const width of [390, 1440]) {
  for (const theme of ['dark', 'light'] as const) {
    test(`ranks and skill use their published meaning at ${width}px in ${theme}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
      const anchored = theme === 'dark';
      const {
        skill,
        clubRating,
        board: data,
        unexpected,
      } = await mockRankingsAndProfile(page, anchored);
      await page.goto('/');
      const board = page.locator('.board');
      const activeLink = board.getByRole('link', { name: /^Alex.*active rank 1.*club rating/i });
      await expect(board.locator('.board-count')).toContainText('Active rank');
      await expect(activeLink).toContainText(String(clubRating));
      const badge = activeLink.locator('.provisional');
      await expect(badge).toHaveCount(0);
      await expect(board.getByRole('listitem')).toHaveCount(2);
      if (width === 390)
        await chooseOption(board.getByRole('combobox', { name: 'Sort' }), 'eventCount');
      else await board.getByRole('button', { name: 'Sort by events attended' }).press('Enter');
      await expect(board.getByRole('listitem').first()).toContainText('Cam');
      const search = board.getByRole('searchbox', { name: 'Search' });
      await search.fill('Alex');
      await expect(board.getByRole('listitem')).toHaveCount(1);
      await expect(activeLink).toBeVisible();
      await search.clear();
      const company = board.getByRole('combobox', { name: 'Company' });
      await chooseOption(company, 'SYD');
      await expect(board.getByRole('listitem')).toHaveCount(1);
      await expect(board.getByRole('link', { name: /^Cam.*active rank 2/i })).toBeVisible();
      await chooseOption(company, 'all');
      const legend = board.getByRole('button', { name: 'How to read the board' });
      await legend.press('Enter');
      await expect(legend).toHaveAttribute('aria-expanded', 'true');
      await expect(board.locator('.board-legend')).toContainText(
        'Movement uses the selected ranking field',
      );
      const guide = board.locator('.board-legend');
      const placing = guide.locator('.legend-term').filter({
        has: page.getByText('Tournament placing', { exact: true }),
      });
      await expect(placing.getByRole('definition')).toContainText(
        /finish in a bracket or division.*only eligible sets as rating evidence.*opponent strength/,
      );
      const seed = guide.locator('.legend-term').filter({
        has: page.getByText('Bracket seed', { exact: true }),
      });
      await expect(seed.getByRole('definition')).toContainText(
        /starting position in a draw.*saved skill and uncertainty.*who advances.*pool place and saved rating strength/,
      );
      await ready(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations,
      ).toEqual([]);
      await page.screenshot({ fullPage: true, path: info.outputPath('active-rank.png') });
      await legend.press('Enter');
      await expect(legend).toHaveAttribute('aria-expanded', 'false');
      await expect(legend).toBeFocused();
      await activeLink.press('Enter');

      const recent = page.getByRole('region', { name: 'Recent play' });
      await expect(recent.getByRole('listitem')).toHaveCount(2);
      await expect(recent.getByRole('listitem').first()).toContainText('Player B');
      await expect(recent.getByRole('listitem').last()).toContainText('Player A');
      await expect(recent.getByRole('link', { name: 'Match log ↓' })).toHaveAttribute(
        'href',
        '#match-log',
      );
      const headline = page.locator('.profile-headline');
      await expect(page.locator('.profile-identity .eyebrow')).toHaveText('Published rank #2');
      await expect(headline.locator('.headline-value')).toHaveText(String(clubRating));
      const explain = headline.getByRole('button', { name: 'Explain: Club rating' });
      await explain.press('Enter');
      const help = page.getByRole('dialog', { name: 'Club rating' });
      await expect(help).toContainText('subtracts any attendance penalty from the skill estimate');
      await page.keyboard.press('Escape');
      await expect(explain).toBeFocused();
      const estimate = page.locator('.profile-stats .stat').filter({ hasText: 'Skill estimate' });
      await expect(estimate.locator('.num')).toHaveText(String(skill));
      await expect(estimate).toContainText('eligible sets and opponent strength');
      if (anchored)
        await expect(estimate).toContainText(
          'Rookie anchoring pulls this figure toward the starting estimate.',
        );
      else await expect(estimate).not.toContainText('Rookie anchoring');
      await ready(page);
      await page.screenshot({ fullPage: true, path: info.outputPath('published-profile.png') });
      const night = page.getByRole('region', { name: 'Rating changes by night' });
      await chooseOption(night.getByRole('combobox', { name: 'Rating night' }), playedNight);
      await expect(night).toContainText('1627.0 → 1651.0');
      await expect(page.getByRole('heading', { name: 'Match log (2 sets)' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations,
      ).toEqual([]);

      await page.goBack();
      const hideInactive = board.getByRole('switch', { name: 'Hide inactive' });
      await expect(hideInactive).toBeChecked();
      await hideInactive.press('Space');
      await expect(hideInactive).not.toBeChecked();
      const publishedLink = board.getByRole('link', {
        name: /^Alex.*published rank 2.*club rating/i,
      });
      await expect(publishedLink).toHaveAttribute('href', `/players/${alex.playerId}`);
      await expect(board.locator('.board-count')).toContainText('Published rank');
      await expect(board.getByRole('listitem')).toHaveCount(3);
      await ready(page);
      await page.screenshot({ fullPage: true, path: info.outputPath('published-rank.png') });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      expect(
        (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations,
      ).toEqual([]);

      if (width === 1440 && theme === 'light') {
        data.rows[0]!.lastPlayedDate = currentNight;
        await hideInactive.press('Space');
        await expect(hideInactive).toBeChecked();
        await page.reload();
        await expect(hideInactive).toBeChecked();
        await expect(publishedLink).toBeVisible();
      }
      expect(unexpected).toEqual([]);
    });

    for (const { label, mainSets, rookieSets, skill, sd, confidence } of provisionalProfiles) {
      test(`provisional profile with ${label} at ${width}px in ${theme}`, async ({
        page,
      }, info) => {
        await page.setViewportSize({ width, height: 900 });
        await page.addInitScript((value) => localStorage.setItem('smashclub:theme', value), theme);
        const { profile, unexpected } = await mockRankingsAndProfile(page, false);
        const rookieOnly = rookieSets > 0;
        const matchCount = mainSets + rookieSets;
        const clubNights = rookieOnly ? [playedNight, currentNight] : [currentNight];
        Object.assign(profile.rating, {
          isProvisional: true,
          skillRating: skill,
          clubRating: skill,
          skillSd: sd,
          activityPenalty: 0,
          missedEvents: 0,
          lastPlayedDate: currentNight,
          eventCount: clubNights.length,
          tournamentCount: clubNights.length,
          mainMatchCount: mainSets,
          rookieMatchCount: rookieSets,
          uniqueOpponentCount: rookieOnly ? 33 : 1,
          rookieRatio: rookieOnly ? 1 : 0,
          matchCount,
          wins: rookieSets,
          losses: mainSets,
          sampleConfidence: confidence,
        });
        profile.nights = clubNights.map((eventKey) => ({
          eventKey,
          played: true,
          preRating: eventKey === playedNight || !rookieOnly ? 1500 : 1913,
          postRating: eventKey === currentNight ? skill : 1913,
          postRd: eventKey === currentNight ? sd : 116,
          revisedRating: skill,
          prePenalty: 0,
          postPenalty: 0,
        }));
        profile.events = Array.from({ length: matchCount }, (_, seq) => {
          const night = profile.nights[rookieOnly && seq >= 25 ? 1 : 0]!;
          return {
            ...profile.events[0]!,
            seq,
            won: rookieOnly,
            isRookie: rookieOnly,
            tournamentId: night.eventKey,
            tournamentDate: `${night.eventKey}T08:00:00Z`,
            postRating: night.postRating,
            postRd: night.postRd,
            revisedRating: night.revisedRating,
          };
        });
        await page.goto(`/players/${alex.playerId}`);

        await expect(page.getByRole('heading', { level: 1, name: alex.name })).toBeVisible();
        await expect(page.locator('.profile-headline .headline-value')).toHaveText(String(skill));
        await expect(page.locator('.profile-headline .headline-band')).toContainText(
          `skill ${skill} ± ${sd}`,
        );
        const estimate = page.locator('.profile-stats .stat').filter({ hasText: 'Skill estimate' });
        await expect(estimate.locator('.num')).toHaveText(String(skill));
        await expect(page.getByText(`${mainSets} main / ${rookieSets} rookie sets`)).toBeVisible();
        await expect(
          page.getByRole('heading', { name: `Match log (${matchCount} sets)` }),
        ).toBeVisible();
        await expect(page.locator('.provisional-note')).toHaveCount(0);
        const confidenceValue = page
          .locator('.profile-stats .stat')
          .filter({ hasText: 'Confidence' })
          .locator('.num');
        await expect(confidenceValue).toHaveText(`${Math.round(confidence * 100)}%`);
        const help = page.getByRole('button', { name: 'Explain: Club rating' });
        await help.press('Enter');
        await expect(page.getByRole('dialog', { name: 'Club rating' })).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(help).toBeFocused();
        await confidenceValue.scrollIntoViewIfNeeded();
        await expect(confidenceValue).toBeInViewport({ ratio: 1 });
        await page.evaluate(() => window.scrollTo(0, 0));
        await ready(page);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
        expect(
          (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations,
        ).toEqual([]);
        await page.screenshot({ fullPage: true, path: info.outputPath('provisional-profile.png') });
        expect(unexpected).toEqual([]);
      });
    }
  }
}

test('only the name travels across the profile before the details appear', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const { board, profile } = await mockRankingsAndProfile(page, false);
  board.rows[1]!.name = profile.player.name = 'Alex';
  await page.goto('/');
  const link = page.locator('.board-link').filter({ hasText: 'Alex' });
  await link.scrollIntoViewIfNeeded();
  await ready(page);
  // Pause at creation so the assertion does not race the compositor on CI.
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      if (this.matches('.profile-name')) {
        animation.pause();
        animation.currentTime = 100;
      }
      return animation;
    };
  });
  await link.press('Enter');
  const name = page.locator('.profile-name.profile-travel');
  await expect(name).toBeVisible();
  await expect(name).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(name).toHaveCSS('box-shadow', 'none');
  const details = page.locator('.profile-stats');
  await expect(details).toHaveCSS('visibility', 'hidden');
  await name.evaluate((el) => el.getAnimations().forEach((animation) => animation.finish()));
  await expect(details).toBeVisible();
  await expect(details).toHaveCSS('opacity', '1');
});

for (const reducedMotion of ['reduce', 'no-preference'] as const) {
  test(`ranking visit restores the chosen row and respects motion preference (${reducedMotion})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 530 });
    await page.emulateMedia({ reducedMotion });
    const { board, profile, unexpected } = await mockRankingsAndProfile(page, false);
    board.rows[1]!.name = profile.player.name = 'Alex';
    const requests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('public.player?')) requests.push(request.url());
    });
    await page.goto('/');
    const link = page.locator('.board-link').filter({ hasText: 'Alex' });
    await link.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await link.focus();
    await expect.poll(() => requests.length).toBe(1);
    const top = await link.evaluate((el) => el.getBoundingClientRect().top);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await link.press('Enter');
    const plot = page.locator('.profile-plot .recharts-responsive-container');
    await expect(plot).toHaveCSS(
      'animation-name',
      reducedMotion === 'reduce' ? 'none' : 'profile-trace',
    );
    const selected = page.locator('.profile-night-marker');
    const currentX = (await selected.boundingBox())!.x;
    await page.locator('.night-selection').click({ position: { x: 5, y: 20 } });
    await expect(page.locator('.rating-night-values')).toContainText('1627.0 → 1651.0');
    await expect.poll(async () => (await selected.boundingBox())!.x).toBeLessThan(currentX);
    await page.goBack();
    await expect(link).toBeFocused();
    await expect
      .poll(() => link.evaluate((el) => el.getBoundingClientRect().top))
      .toBeCloseTo(top, 0);
    expect(requests).toHaveLength(1);
    expect(unexpected).toEqual([]);
  });
}

for (const width of [390, 1440]) {
  test(`Back to rankings returns to a filtered board at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 680 });
    const { unexpected } = await mockRankingsAndProfile(page, false);
    await page.goto('/');
    const search = page.locator('.board').getByRole('searchbox', { name: 'Search' });
    await search.fill('Alex');
    const link = page.locator('.board-link').filter({ hasText: 'Alex' });
    await link.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: /Alex/ })).toBeVisible();
    const back = page.getByRole('link', { name: 'Back to rankings' });
    await expect(back).toHaveAttribute('href', '/');
    await back.press('Enter');
    await expect(link).toBeFocused();
    await expect(search).toHaveValue('Alex');
    await expect(page.locator('.board-link')).toHaveCount(1);
    expect(unexpected).toEqual([]);
  });
}

test('direct player links return to rankings without navigating away from the app', async ({
  page,
}) => {
  const { unexpected } = await mockRankingsAndProfile(page, false);
  await page.goto(`/players/${alex.playerId}`);
  await page.getByRole('link', { name: 'Back to rankings' }).click();
  await expect(page.locator('.board')).toBeVisible();
  expect(unexpected).toEqual([]);
});
