import { describe, expect, it } from 'vitest';
import { loginSearch, operatorDestination, operatorPath } from '../src/lib/operatorDestination';

const plan = '3048c081-1afa-4eab-a0a0-622853293ae2';
const station = 'afcc7fd0-e377-4832-9de0-18a3fa0c194a';

describe('operator sign-in continuation', () => {
  it('builds the assigned route from canonical IDs and the broadcast view', () => {
    const target = operatorDestination({
      operate: plan.toUpperCase(),
      view: 'broadcast',
      station: station.toUpperCase(),
      token: 'fixture-invite',
      hash: '#fixture',
      returnTo: '/me',
    });
    expect(operatorPath(target!)).toBe(`/operate/${plan}?view=broadcast&station=${station}`);
  });

  it.each([['1'], [`${plan}\n`], ['/events'], [[plan]]])(
    'ignores an invalid plan ID %j',
    (operate) => {
      expect(operatorDestination({ operate })).toBeUndefined();
    },
  );

  it('returns only to a validated capture route and never forwards input credentials', () => {
    const target = (capture: string) =>
      operatorPath(
        operatorDestination(
          loginSearch({
            operate: plan,
            view: 'broadcast',
            station,
            capture,
            password: 'secret',
            source: '//other.test',
          }),
        )!,
      );
    expect(target('obs')).toBe(`/capture/${plan}?station=${station}&source=obs`);
    expect(target('browser')).toBe(`/capture/${plan}?station=${station}`);
    expect(target('//other.test')).toBe(`/operate/${plan}?view=broadcast&station=${station}`);
  });

  it('ignores unsupported station and view combinations', () => {
    expect(operatorPath(operatorDestination({ operate: plan, view: '/play', station })!)).toBe(
      `/operate/${plan}`,
    );
    expect(operatorPath(operatorDestination({ operate: plan, view: 'history', station })!)).toBe(
      `/operate/${plan}?view=history`,
    );
    expect(
      operatorPath(operatorDestination({ operate: plan, view: 'broadcast', station: 'name' })!),
    ).toBe(`/operate/${plan}?view=broadcast`);
  });

  it('preserves an explicit profile-claim continuation', () => {
    expect(loginSearch({ claim: station, operate: plan }).claim).toBe(station);
    expect(operatorDestination(loginSearch({ claim: station, operate: plan }))).toBeUndefined();
  });

  it('allows Crowd Picks sign-in to return only to its home or a valid event', () => {
    expect(loginSearch({ crowdPicks: 'home' }).crowdPicks).toBe('home');
    expect(loginSearch({ crowdPicks: plan.toUpperCase() }).crowdPicks).toBe(plan);
    expect(loginSearch({ crowdPicks: '//other.example' }).crowdPicks).toBeUndefined();
    expect(loginSearch({ crowdPicks: plan, operate: plan }).crowdPicks).toBeUndefined();
    expect(loginSearch({ crowdPicks: plan, claim: station }).crowdPicks).toBeUndefined();
  });
});

it('returns a reporter to a validated event and player without accepting a redirect or guest pass', () => {
  expect(loginSearch({ play: plan, player: station, token: 'ignore' })).toMatchObject({
    play: plan,
    player: station,
  });
  expect(loginSearch({ play: '//other.example', player: station }).player).toBeUndefined();
  expect(loginSearch({ play: plan, player: '?pass=secret' }).player).toBeUndefined();
  expect(loginSearch({ play: plan, operate: plan }).play).toBeUndefined();
});
