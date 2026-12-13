import { afterEach, describe, it, expect, vi } from 'vitest';
import { sampleObs } from '../src/lib/capture/obsFeed';
import type { ObsSocket } from '../src/lib/capture/obsSocket';

function feed() {
  vi.useFakeTimers();
  const drawImage = vi.fn(),
    stopTrack = vi.fn(),
    ready = vi.fn(),
    fail = vi.fn();
  const stream = { getTracks: () => [{ stop: stopTrack }] };
  const captureStream = vi.fn(() => stream);
  vi.stubGlobal('document', {
    createElement: () => ({ captureStream, getContext: () => ({ drawImage }) }),
  });
  const image = { naturalWidth: 1920, naturalHeight: 1080, decode: vi.fn(async () => {}) };
  vi.stubGlobal('Image', function () {
    return { ...image };
  });
  const request = vi.fn(async () => ({ imageData: 'data:image/jpeg;base64,AA==' }));
  const connection = { request } as unknown as Pick<ObsSocket, 'request'>;
  const stop = sampleObs(connection, 'HDMI', ready, fail);
  return { image, request, stop, stopTrack, ready, stream, drawImage, captureStream, fail };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('OBS JPEG sampler', () => {
  it('exposes one stream for five samples per second and releases it on stop', async () => {
    const { request, drawImage, captureStream, ready, stream, stop, stopTrack, fail } = feed();
    await vi.advanceTimersByTimeAsync(990);
    expect(request).toHaveBeenCalledTimes(5);
    expect(request).toHaveBeenCalledWith('GetSourceScreenshot', {
      sourceName: 'HDMI',
      imageFormat: 'jpg',
      imageWidth: 1920,
      imageHeight: 1080,
      imageCompressionQuality: 90,
    });
    expect(captureStream).toHaveBeenCalledExactlyOnceWith(5);
    expect(ready).toHaveBeenCalledExactlyOnceWith(stream);
    expect(drawImage).toHaveBeenCalledTimes(5);
    stop();
    await vi.advanceTimersByTimeAsync(1000);
    expect(request).toHaveBeenCalledTimes(5);
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(fail).not.toHaveBeenCalled();
  });
  it('never queues requests or delivers a screenshot arriving after stop', async () => {
    const { request, stop, ready, drawImage, fail } = feed();
    let complete!: () => void;
    request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = () => resolve({ imageData: 'data:image/jpeg;base64,AA==' });
        }),
    );
    await vi.advanceTimersByTimeAsync(1200);
    expect(request).toHaveBeenCalledOnce();
    stop();
    complete();
    await vi.advanceTimersByTimeAsync(1000);
    expect(ready).not.toHaveBeenCalled();
    expect(drawImage).not.toHaveBeenCalled();
    expect(fail).not.toHaveBeenCalled();
  });
  it('declines an unexpected URL without allowing a frame to trigger a remote fetch', async () => {
    const { request, image, ready, fail } = feed();
    request.mockResolvedValueOnce({ imageData: 'https://example.com/image.jpg' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(request).toHaveBeenCalledOnce();
    expect(image.decode).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledOnce();
  });
  it('ends a stream when the source changes to the wrong aspect ratio', async () => {
    const { image, ready, fail, stopTrack } = feed();
    await vi.advanceTimersByTimeAsync(120);
    image.naturalWidth = 1440;
    await vi.advanceTimersByTimeAsync(1000);
    expect(ready).toHaveBeenCalledOnce();
    expect(stopTrack).toHaveBeenCalledOnce();
    expect(fail).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('16:9'));
  });
});
