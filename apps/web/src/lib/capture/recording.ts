export type RecordingMode = 'clips' | 'set';
export type ClipCue = { time: number; text: string };
export type CaptureClip = {
  startedAt: number;
  label: string;
  duration: number;
  video: Blob;
  cues: ClipCue[];
};

export const capacity = 256 * 1024 * 1024;
const reserve = 16 * 1024 * 1024;
export const minimumSpace = reserve * 2;
const step = 9000;
const followThrough = 3000;

interface RecordingWindow {
  recorder: MediaRecorder;
  chunks: Blob[];
  start: number;
  startedAt: number;
  cues: ClipCue[];
  invalid: boolean;
}
interface Options {
  stream: MediaStream;
  label: string;
  mode: RecordingMode;
  available: number;
  save: (clip: CaptureClip) => void;
  ended: (error?: string) => void;
}

// MediaRecorder timeslices aren't independently playable. Overlap two whole
// recordings by nine seconds so every clip has a header, lead-in and ending.
// The second encoder is never used in full-set mode.
export function startRecording({ stream, label, mode, available, save, ended }: Options) {
  const active = new Set<RecordingWindow>();
  let timer: ReturnType<typeof setInterval> | undefined;
  let error: string | undefined;
  let stopped = false;
  let remaining = available;
  const full = 'Recording space is full. Download and remove a recording before starting again.';
  const unsupported =
    mode === 'clips'
      ? 'Highlight recording failed. Check your video source and try Full set.'
      : 'Recording failed. Check that your video source is still available.';

  function stop(reason?: string) {
    error ??= reason;
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
    stream.removeEventListener('inactive', disconnected);
    for (const window of active) {
      if (window.recorder.state !== 'inactive') window.recorder.stop();
    }
    if (!active.size) ended(error);
  }
  function disconnected() {
    stop('Recording stopped when the source disconnected.');
  }

  function rotate() {
    if (stopped) return;
    if (active.size >= 2) {
      const oldest = active.values().next().value!;
      if (oldest.recorder.state !== 'inactive') oldest.recorder.stop();
      else return; // Don't queue up encoders if the tab was suspended.
    }
    try {
      const recorder = new MediaRecorder(stream, { videoBitsPerSecond: 4_000_000 });
      const slot: RecordingWindow = {
        recorder,
        chunks: [],
        start: performance.now(),
        startedAt: Date.now(),
        cues: [],
        invalid: false,
      };
      recorder.addEventListener('dataavailable', ({ data }) => {
        if (!data.size || slot.invalid) return;
        if (data.size > remaining) {
          // Dropping a middle or final chunk could produce a corrupt download.
          slot.invalid = true;
          error = 'Recording exceeded the local limit. The incomplete video was discarded.';
          stop();
          return;
        }
        slot.chunks.push(data);
        remaining -= data.size;
        if (remaining < reserve) stop(full);
      });
      recorder.addEventListener('error', () => {
        slot.invalid = true;
        stop(unsupported);
      });
      recorder.addEventListener(
        'stop',
        () => {
          active.delete(slot);
          if (!slot.invalid && (mode === 'set' || slot.cues.length)) {
            if (slot.chunks.length) {
              const video = new Blob(slot.chunks, {
                type: slot.chunks[0]!.type || recorder.mimeType,
              });
              save({
                startedAt: slot.startedAt,
                duration: Math.round(performance.now() - slot.start) / 1000,
                label,
                cues: slot.cues,
                video,
              });
            } else error ??= 'No video was received. Check the source and try again.';
          } else {
            for (const chunk of slot.chunks) remaining += chunk.size;
          }
          if (stopped && !active.size) ended(error);
          else if (!stopped && !stream.active) disconnected();
        },
        { once: true },
      );
      recorder.start(1000);
      active.add(slot);
    } catch {
      stop(unsupported);
    }
  }

  stream.addEventListener('inactive', disconnected);
  if (remaining < minimumSpace) stop(full);
  else if (!stream.getVideoTracks().some((track) => track.readyState === 'live')) disconnected();
  else rotate();
  if (!stopped && mode === 'clips') timer = setInterval(rotate, step);
  return {
    stop,
    release(bytes: number) {
      remaining = Math.min(capacity, remaining + bytes);
    },
    mark(text: string) {
      if (stopped) return;
      const now = performance.now();
      const running = Array.from(active).filter((slot) => slot.recorder.state === 'recording');
      const slot =
        running.find((item) => now - item.start < step * 2 - followThrough) ?? running.at(-1);
      if (!slot) return;
      const offset = now - slot.start;
      slot.cues.push({ time: Math.round(offset) / 1000, text });
      return mode === 'set'
        ? 'Marker added.'
        : `Clip marked. Ready near ${new Date(Date.now() + Math.max(0, step * 2 - offset)).toLocaleTimeString()}.`;
    },
  };
}

export function timecode(seconds: number) {
  return new Date(Math.round(seconds * 1000)).toISOString().slice(11, 23);
}

export function captions(cues: ClipCue[], duration: number) {
  const lines = ['WEBVTT', ''];
  for (const cue of cues.toSorted((a, b) => a.time - b.time)) {
    const text = cue.text
      .trim()
      .replaceAll(/\s+/g, ' ')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
    if (text && cue.time >= 0 && cue.time < duration) {
      lines.push(
        `${timecode(cue.time)} --> ${timecode(Math.min(cue.time + 3, duration))}`,
        text,
        '',
      );
    }
  }
  return `${lines.join('\n')}\n`;
}
