import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  capacity,
  minimumSpace,
  captions,
  startRecording,
  type CaptureClip,
} from '../src/lib/capture/recording';

const recorders: FakeRecorder[] = [];
class FakeRecorder extends EventTarget {
  state = 'inactive';
  start() {
    recorders.push(this);
    this.state = 'recording';
    this.emit('header');
  }
  emit(text: string, size?: number) {
    const data = new Blob([text], { type: 'video/webm' });
    if (size) Object.defineProperty(data, 'size', { value: size });
    this.dispatchEvent(Object.assign(new Event('dataavailable'), { data }));
  }
  stop() {
    this.state = 'inactive';
    // The final chunk arrives after stop() returns.
    setTimeout(() => {
      this.emit('tail');
      this.dispatchEvent(new Event('stop'));
    }, 0);
  }
}
function setup(mode: 'clips' | 'set' = 'clips', available = capacity) {
  const track = { readyState: 'live', stop: vi.fn() };
  const stream = Object.assign(new EventTarget(), { active: true, getVideoTracks: () => [track] });
  const ended = vi.fn();
  const saved: CaptureClip[] = [];
  const session = startRecording({
    stream: stream as unknown as MediaStream,
    label: 'Main stage',
    mode,
    available,
    save: (clip) => saved.push(clip),
    ended,
  });
  return { stream, track, ended, saved, session };
}

describe('local capture recording', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('MediaRecorder', FakeRecorder);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    recorders.length = 0;
  });
  it('keeps playable boundaries and the lead-up to events across a window change', async () => {
    const { session, saved, ended, track } = setup();
    vi.advanceTimersByTime(12_000);
    session.mark('Stock');
    session.mark('Rally');
    vi.advanceTimersByTime(4_000);
    session.mark('Winner');
    vi.advanceTimersByTime(2_050);
    expect(saved).toHaveLength(1);
    expect(saved[0]?.cues).toEqual([
      { time: 12, text: 'Stock' },
      { time: 12, text: 'Rally' },
    ]);
    expect(await saved[0]!.video.text()).toBe('headertail');
    session.stop();
    session.stop();
    vi.runAllTimers();
    expect(saved).toHaveLength(2);
    expect(saved[1]?.cues).toEqual([{ time: 7, text: 'Winner' }]);
    expect(await saved[1]!.video.text()).toBe('headertail');
    expect(ended).toHaveBeenCalledOnce();
    expect(track.stop).not.toHaveBeenCalled();
  });
  it('recycles unmarked clips and keeps only the marked recording if the source ends', () => {
    const { stream, session, saved, ended } = setup();
    vi.advanceTimersByTime(65_000);
    expect(saved).toEqual([]);
    expect(recorders.filter((item) => item.state === 'recording')).toHaveLength(2);
    session.mark('Trade');
    stream.dispatchEvent(new Event('inactive'));
    vi.runAllTimers();
    expect(saved).toHaveLength(1);
    expect(ended).toHaveBeenCalledWith(expect.stringContaining('disconnected'));
  });
  it('keeps a full set even without markers and stops at the local limit', () => {
    const { saved, ended } = setup('set', minimumSpace);
    vi.advanceTimersByTime(24_000);
    expect(recorders).toHaveLength(1);
    recorders[0]!.emit('video', minimumSpace - 1000);
    vi.runAllTimers();
    expect(saved[0]?.duration).toBe(24);
    expect(ended).toHaveBeenCalledWith(expect.stringContaining('space'));
  });
  it('reports a recording error without exposing incomplete video', () => {
    const { saved, ended } = setup('set');
    recorders[0]!.dispatchEvent(new Event('error'));
    vi.runAllTimers();
    expect(saved).toHaveLength(0);
    expect(ended).toHaveBeenCalledWith(expect.stringContaining('failed'));
  });
  it('escapes edited text and clips cues to the available video', () => {
    expect(
      captions(
        [
          { time: 3, text: 'too late' },
          { time: 1.125, text: 'A\n <B> & C' },
          { time: 0, text: ' ' },
        ],
        2.1,
      ),
    ).toBe('WEBVTT\n\n00:00:01.125 --> 00:00:02.100\nA &lt;B&gt; &amp; C\n\n');
  });
});
