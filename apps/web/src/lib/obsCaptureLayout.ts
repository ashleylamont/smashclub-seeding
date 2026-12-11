export const gameAspects = {
  '16:9': 16 / 9,
  '4:3': 4 / 3,
  '3:2': 3 / 2,
  '1:1': 1,
} as const;

export const cameraAspects = {
  '16:9': 16 / 9,
  '4:3': 4 / 3,
  '1:1': 1,
  '9:16': 9 / 16,
} as const;

export const defaultCaptureAspect = '16:9';

export type CaptureLayout = {
  gameAspect: keyof typeof gameAspects | null;
  camera: boolean;
  cameraAspect: keyof typeof cameraAspects;
  cameraSize: 'standard' | 'large';
};

function allowedAspect<T extends string>(value: string | null, options: Record<T, number>) {
  return value !== null && Object.hasOwn(options, value) ? (value as T) : null;
}

export function readCaptureLayout(search: string): CaptureLayout {
  const params = new URLSearchParams(search);
  return {
    gameAspect: allowedAspect(params.get('gameAspect'), gameAspects),
    camera: params.get('camera') === '1',
    cameraAspect: allowedAspect(params.get('cameraAspect'), cameraAspects) ?? defaultCaptureAspect,
    cameraSize: params.get('cameraSize') === 'large' ? 'large' : 'standard',
  };
}

export function writeCaptureLayout(params: URLSearchParams, layout: CaptureLayout) {
  params.delete('gameAspect');
  params.delete('camera');
  params.delete('cameraAspect');
  params.delete('cameraSize');
  if (layout.gameAspect) {
    params.set('gameAspect', layout.gameAspect);
    params.delete('captureWidth');
    params.delete('captureHeight');
  }
  if (layout.camera) params.set('camera', '1');
  if (layout.cameraAspect !== defaultCaptureAspect) params.set('cameraAspect', layout.cameraAspect);
  if (layout.cameraSize === 'large') params.set('cameraSize', 'large');
}

export type OverlaySidebar = {
  eventIdentity: boolean;
  eventProgress: boolean;
  recentResults: 'sidebar' | 'ticker' | 'hidden';
  guestQr: boolean;
  ladderStandings: boolean;
};

export function readOverlaySidebar(search: string): OverlaySidebar {
  const params = new URLSearchParams(search);
  const recentResults = params.get('recentResults');
  return {
    eventIdentity: params.get('eventIdentity') !== '0',
    eventProgress: params.get('eventProgress') !== '0',
    recentResults:
      recentResults === 'ticker' || recentResults === 'hidden' ? recentResults : 'sidebar',
    guestQr: params.get('guestQr') !== '0',
    ladderStandings: params.get('ladderStandings') === '1',
  };
}

export function writeOverlaySidebar(params: URLSearchParams, sidebar: OverlaySidebar) {
  for (const key of ['eventIdentity', 'eventProgress', 'guestQr'] as const) {
    if (sidebar[key]) params.delete(key);
    else params.set(key, '0');
  }
  if (sidebar.recentResults === 'sidebar') params.delete('recentResults');
  else params.set('recentResults', sidebar.recentResults);
  if (sidebar.ladderStandings) params.set('ladderStandings', '1');
  else params.delete('ladderStandings');
}
