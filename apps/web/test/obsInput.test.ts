import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObsSocket } from '../src/lib/capture/obsSocket';
import { ObsDirector } from '../src/lib/capture/obsDirector';

class SocketStub extends EventTarget {
  static latest: SocketStub;
  static OPEN = 1;
  readyState = SocketStub.OPEN;
  sent: { op: number; d: Record<string, unknown> }[] = [];
  url: string;
  constructor(url: string) {
    super();
    this.url = url;
    SocketStub.latest = this;
  }
  send(message: string) {
    this.sent.push(JSON.parse(message));
  }
  receive(op: number, d: unknown) {
    this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ op, d }) }));
  }
  close(code = 1000) {
    if (this.readyState !== SocketStub.OPEN) return;
    this.readyState = 3;
    this.dispatchEvent(Object.assign(new Event('close'), { code }));
  }
}

function openConnection() {
  vi.stubGlobal('WebSocket', SocketStub);
  const offline = vi.fn();
  const obs = new ObsSocket('test password', offline);
  const socket = SocketStub.latest;
  return { obs, socket, offline };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('local OBS operator connection', () => {
  it('proves the password only to loopback and pairs reordered responses by ID', async () => {
    const { obs, socket, offline } = openConnection();
    expect(socket.url).toBe('ws://127.0.0.1:4455');
    socket.receive(0, { authentication: { salt: 'salt', challenge: 'nonce' } });
    await vi.waitFor(() => expect(socket.sent).toHaveLength(1));
    const hash = (text: string) => createHash('sha256').update(text).digest('base64');
    expect(socket.sent[0]).toEqual({
      op: 1,
      d: {
        rpcVersion: 1,
        eventSubscriptions: 4,
        authentication: hash(`${hash('test passwordsalt')}nonce`),
      },
    });
    socket.receive(2, { negotiatedRpcVersion: 1 });
    await obs.connected;
    const sources = obs.request('GetInputList');
    const scenes = obs.request('GetSceneList');
    const changed = vi.fn();
    obs.onSceneChange = changed;
    socket.receive(5, {
      eventType: 'CurrentProgramSceneChanged',
      eventData: { sceneName: 'Hands' },
    });
    expect(changed).toHaveBeenCalledWith('Hands');
    socket.receive(7, {
      requestId: '2',
      requestStatus: { result: true },
      responseData: { scenes: [] },
    });
    socket.receive(7, {
      requestId: '1',
      requestStatus: { result: true },
      responseData: { inputs: [] },
    });
    await expect(scenes).resolves.toEqual({ scenes: [] });
    await expect(sources).resolves.toEqual({ inputs: [] });
    const pending = obs.request('GetSourceScreenshot');
    socket.close();
    await expect(pending).rejects.toThrow(/stopped responding/);
    expect(offline).toHaveBeenCalledOnce();
  });
  it('refuses a connection without authentication', async () => {
    const { obs, socket } = openConnection();
    socket.receive(0, { rpcVersion: 1 });
    await expect(obs.connected).rejects.toThrow(/password authentication/);
    expect(socket.sent).toEqual([]);
  });
  it('makes an authentication rejection actionable without exposing the password', async () => {
    const { obs, socket } = openConnection();
    socket.close(4009);
    await expect(obs.connected).rejects.toThrow(
      /^Check the password in OBS WebSocket Server Settings and try again\.$/,
    );
  });
});

function desk() {
  vi.useFakeTimers();
  const shots: string[] = [];
  const save = vi.fn();
  const onError = vi.fn();
  let scene = 'Gameplay';
  const setScene = (name: string) => {
    scene = name;
    obs.onSceneChange?.(name);
  };
  const obs = {
    request: vi.fn(async (name: string, args?: { sceneName: string }) => {
      if (name === 'GetCurrentProgramScene') return { currentProgramSceneName: scene };
      if (name === 'GetReplayBufferStatus') return { outputActive: true };
      if (name === 'SaveReplayBuffer') save();
      if (name === 'SetCurrentProgramScene' && args) {
        shots.push(args.sceneName);
        setScene(args.sceneName);
      }
    }),
  } as unknown as Pick<ObsSocket, 'request' | 'onSceneChange'>;
  const director = new ObsDirector(
    obs,
    { game: 'Gameplay', reaction: 'Players', replay: true },
    'previous',
    onError,
  );
  return { obs, shots, save, director, setScene, onError };
}
describe('optional OBS reactions', () => {
  it('uses one replay per fresh win and cuts only after the game display clears', async () => {
    const { shots, save, director, onError } = desk();
    director.observe('previous', 'finished');
    director.observe('previous', 'waiting');
    await vi.advanceTimersByTimeAsync(50);
    expect(save).not.toHaveBeenCalled();
    director.observe('new', 'finished');
    director.observe('new', 'finished');
    await vi.advanceTimersByTimeAsync(3000);
    expect(shots).toEqual([]);
    expect(save).toHaveBeenCalledOnce();
    director.observe('new', 'waiting');
    await vi.advanceTimersByTimeAsync(3999);
    expect(shots).toEqual(['Players']);
    await vi.advanceTimersByTimeAsync(1);
    expect(shots).toEqual(['Players', 'Gameplay']);
    expect(onError).not.toHaveBeenCalled();
  });
  it('skips old markers and coalesces close highlights without dropping a win', async () => {
    const { obs, save, onError } = desk();
    const director = new ObsDirector(
      obs,
      { game: 'Gameplay', replay: true, highlights: true, initialMoment: 'old' },
      undefined,
      onError,
    );
    director.observe(undefined, 'playing', 'old');
    await vi.advanceTimersByTimeAsync(1);
    expect(save).not.toHaveBeenCalled();
    director.observe(undefined, 'playing', 'hit');
    await vi.advanceTimersByTimeAsync(500);
    director.observe(undefined, 'playing', 'stock');
    await vi.advanceTimersByTimeAsync(500);
    expect(save).toHaveBeenCalledOnce();
    director.observe('win', 'finished');
    await vi.advanceTimersByTimeAsync(500);
    expect(save).toHaveBeenCalledTimes(2);
    await director.stop();
    await director.replay();
    expect(save).toHaveBeenCalledTimes(2);
  });
  it('leaves OBS completely read-only with both controls off', async () => {
    const { obs, onError } = desk();
    const viewer = new ObsDirector(obs, { game: 'Gameplay', replay: false }, undefined, onError);
    viewer.observe('one', 'finished');
    viewer.observe('one', 'waiting');
    await vi.advanceTimersByTimeAsync(15000);
    expect(obs.request).not.toHaveBeenCalled();
  });
  it('does not seize the program after a manual cut, even if the operator switches back', async () => {
    const { director, setScene, shots } = desk();
    director.observe('one', 'finished');
    director.observe('one', 'waiting');
    await vi.advanceTimersByTimeAsync(400);
    setScene('Break');
    setScene('Players');
    await vi.advanceTimersByTimeAsync(4500);
    expect(shots).toEqual(['Players']);
  });
  it('returns early if another game starts, or upon leaving the capture page', async () => {
    const { director, shots } = desk();
    director.observe('one', 'finished');
    director.observe('one', 'waiting');
    await vi.advanceTimersByTimeAsync(500);
    director.observe('one', 'intro');
    await vi.advanceTimersByTimeAsync(500);
    expect(shots).toEqual(['Players', 'Gameplay']);
    director.observe('two', 'finished');
    director.observe('two', 'waiting');
    await vi.advanceTimersByTimeAsync(500);
    await director.stop();
    expect(shots).toEqual(['Players', 'Gameplay', 'Players', 'Gameplay']);
  });
  it.each(['finished', 'between'])(
    'shows a single reaction even when phase stays %s',
    async (phase) => {
      const { director, shots } = desk();
      director.observe('one', 'finished');
      director.observe(phase === 'between' ? undefined : 'one', phase);
      await vi.advanceTimersByTimeAsync(3250);
      expect(shots).toEqual(['Players']);
      await vi.advanceTimersByTimeAsync(4000);
      director.observe('one', 'waiting');
      await vi.advanceTimersByTimeAsync(500);
      expect(shots).toEqual(['Players', 'Gameplay']);
    },
  );
  it('cancels a pending camera cut on disconnect, manual takeover or new play', async () => {
    for (const cancel of ['disconnect', 'takeover', 'playing']) {
      const { director, shots, setScene } = desk();
      director.observe('one', 'finished');
      await vi.advanceTimersByTimeAsync(1000);
      if (cancel === 'disconnect') await director.stop();
      else if (cancel === 'takeover') {
        setScene('Break');
        setScene('Gameplay');
      } else director.observe('one', 'playing');
      await vi.advanceTimersByTimeAsync(5000);
      expect(shots).toEqual([]);
    }
  });
  it('ignores stale wins, other scenes and a changed match', async () => {
    const { director, shots, setScene } = desk();
    director.observe('one', 'finished');
    director.observe('one', 'intermission');
    await vi.advanceTimersByTimeAsync(12000);
    director.observe('one', 'waiting');
    await vi.advanceTimersByTimeAsync(100);
    setScene('Break');
    director.observe('two', 'finished');
    director.observe('two', 'waiting');
    await vi.advanceTimersByTimeAsync(100);
    setScene('Gameplay');
    director.observe('three', 'finished');
    director.observe(undefined, 'waiting');
    await vi.advanceTimersByTimeAsync(100);
    expect(shots).toEqual([]);
  });
});
