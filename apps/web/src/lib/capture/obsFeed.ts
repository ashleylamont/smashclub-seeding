import type { ObsSocket } from './obsSocket';

// Only one screenshot can be in flight. A busy OBS slows the sampler rather
// than building a queue of increasingly stale frames.
export function sampleObs(
  obs: Pick<ObsSocket, 'request'>,
  sourceName: string,
  ready: (stream: MediaStream) => void,
  fail: (message: string) => void,
) {
  const canvas = document.createElement('canvas');
  canvas.width = 1920;
  canvas.height = 1080;
  const context = canvas.getContext('2d', { alpha: false });
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  let stream: MediaStream | undefined;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
  };

  async function sample() {
    const begin = performance.now();
    try {
      if (!context || !canvas.captureStream) {
        fail('This browser cannot sample an OBS preview. Use browser capture instead.');
        return;
      }
      const { imageData } = await obs.request('GetSourceScreenshot', {
        sourceName,
        imageFormat: 'jpg',
        imageWidth: canvas.width,
        imageHeight: canvas.height,
        imageCompressionQuality: 90,
      });
      if (stopped) return;
      if (!/^data:image\/jpe?g;base64,/.test(imageData)) throw new Error();
      const frame = new Image();
      frame.src = imageData;
      await frame.decode();
      if (stopped) return;
      if (frame.naturalWidth !== canvas.width || frame.naturalHeight !== canvas.height) {
        stop();
        fail('Choose a clean 16:9 game input in OBS.');
        return;
      }
      context.drawImage(frame, 0, 0);
      if (!stream) {
        stream = canvas.captureStream(5);
        ready(stream);
      }
      if (!stopped) timer = setTimeout(sample, Math.max(0, 200 - (performance.now() - begin)));
    } catch {
      if (stopped) return;
      stop();
      fail(
        'OBS stopped sending game frames. Check the selected source and try again, or use browser capture.',
      );
    }
  }

  // Give the caller ownership of stop() before an unsupported browser
  // can report a synchronous failure and offer a retry.
  queueMicrotask(() => {
    if (!stopped) void sample();
  });
  return stop;
}
