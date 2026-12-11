import { describe, expect, it } from 'vitest';
import {
  readCaptureLayout,
  readOverlaySidebar,
  writeCaptureLayout,
  writeOverlaySidebar,
} from '../src/lib/obsCaptureLayout';

describe('OBS capture layout URL', () => {
  it('defaults to legacy gameplay and leaves the camera off', () => {
    expect(readCaptureLayout('')).toEqual({
      gameAspect: null,
      camera: false,
      cameraAspect: '16:9',
      cameraSize: 'standard',
    });
    expect(readCaptureLayout('?captureWidth=71&captureHeight=70')).toEqual(readCaptureLayout(''));
  });

  it('validates game and camera choices independently', () => {
    expect(readCaptureLayout('?gameAspect=4:3&camera=1&cameraAspect=9:16')).toEqual({
      gameAspect: '4:3',
      camera: true,
      cameraAspect: '9:16',
      cameraSize: 'standard',
    });
    expect(readCaptureLayout('?gameAspect=9:16&camera=yes&cameraAspect=3:2')).toEqual(
      readCaptureLayout(''),
    );
    expect(readCaptureLayout('?gameAspect=1:1&camera=1&cameraAspect=auto')).toEqual({
      gameAspect: '1:1',
      camera: true,
      cameraAspect: '16:9',
      cameraSize: 'standard',
    });
  });

  it('normalises sidebar settings and keeps the existing guest QR switch', () => {
    const initial = readOverlaySidebar('?recentResults=invalid&guestQr=0');
    expect(initial).toEqual({
      eventIdentity: true,
      eventProgress: true,
      recentResults: 'sidebar',
      guestQr: false,
      ladderStandings: false,
    });
    const params = new URLSearchParams('station=stage&guestQr=0');
    const next = {
      ...initial,
      eventIdentity: false,
      eventProgress: false,
      recentResults: 'ticker',
    } as const;
    writeOverlaySidebar(params, next);
    expect(readOverlaySidebar(params.toString())).toEqual(next);
    writeOverlaySidebar(params, readOverlaySidebar(''));
    expect(params.toString()).toBe('station=stage');
  });

  it('keeps the optional ladder sidebar local to the selected OBS source', () => {
    const params = new URLSearchParams('station=stage&ladderStandings=1');
    const enabled = readOverlaySidebar(params.toString());
    expect(enabled.ladderStandings).toBe(true);
    writeOverlaySidebar(params, { ...enabled, ladderStandings: false });
    expect(params.toString()).toBe('station=stage');
    expect(readOverlaySidebar('?ladderStandings=yes').ladderStandings).toBe(false);
  });

  it('retains legacy dimensions until a game preset replaces them', () => {
    const params = new URLSearchParams('captureWidth=71&captureHeight=70&station=stage');
    writeCaptureLayout(params, {
      gameAspect: null,
      camera: true,
      cameraAspect: '1:1',
      cameraSize: 'standard',
    });
    expect(Object.fromEntries(params)).toEqual({
      captureWidth: '71',
      captureHeight: '70',
      station: 'stage',
      camera: '1',
      cameraAspect: '1:1',
    });
    writeCaptureLayout(params, {
      gameAspect: '16:9',
      camera: false,
      cameraAspect: '1:1',
      cameraSize: 'large',
    });
    expect(Object.fromEntries(params)).toEqual({
      station: 'stage',
      gameAspect: '16:9',
      cameraAspect: '1:1',
      cameraSize: 'large',
    });
    expect(readCaptureLayout(params.toString())).toEqual({
      gameAspect: '16:9',
      camera: false,
      cameraAspect: '1:1',
      cameraSize: 'large',
    });
  });
});
