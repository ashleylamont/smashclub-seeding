import { describe, expect, it } from 'vitest';
import { readCaptureLayout, writeCaptureLayout } from '../src/lib/obsCaptureLayout';

describe('OBS capture layout URL', () => {
  it('defaults to legacy gameplay and leaves the camera off', () => {
    expect(readCaptureLayout('')).toEqual({
      gameAspect: null,
      camera: false,
      cameraAspect: '16:9',
    });
    expect(readCaptureLayout('?captureWidth=71&captureHeight=70')).toEqual(readCaptureLayout(''));
  });

  it('validates game and camera choices independently', () => {
    expect(readCaptureLayout('?gameAspect=4:3&camera=1&cameraAspect=9:16')).toEqual({
      gameAspect: '4:3',
      camera: true,
      cameraAspect: '9:16',
    });
    expect(readCaptureLayout('?gameAspect=9:16&camera=yes&cameraAspect=3:2')).toEqual(
      readCaptureLayout(''),
    );
    expect(readCaptureLayout('?gameAspect=1:1&camera=1&cameraAspect=auto')).toEqual({
      gameAspect: '1:1',
      camera: true,
      cameraAspect: '16:9',
    });
  });

  it('retains legacy dimensions until a game preset replaces them', () => {
    const params = new URLSearchParams('captureWidth=71&captureHeight=70&station=stage');
    writeCaptureLayout(params, { gameAspect: null, camera: true, cameraAspect: '1:1' });
    expect(Object.fromEntries(params)).toEqual({
      captureWidth: '71',
      captureHeight: '70',
      station: 'stage',
      camera: '1',
      cameraAspect: '1:1',
    });
    writeCaptureLayout(params, { gameAspect: '16:9', camera: false, cameraAspect: '1:1' });
    expect(Object.fromEntries(params)).toEqual({
      station: 'stage',
      gameAspect: '16:9',
      cameraAspect: '1:1',
    });
    expect(readCaptureLayout(params.toString())).toEqual({
      gameAspect: '16:9',
      camera: false,
      cameraAspect: '1:1',
    });
  });
});
