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
  };
}

export function writeCaptureLayout(params: URLSearchParams, layout: CaptureLayout) {
  params.delete('gameAspect');
  params.delete('camera');
  params.delete('cameraAspect');
  if (layout.gameAspect) {
    params.set('gameAspect', layout.gameAspect);
    params.delete('captureWidth');
    params.delete('captureHeight');
  }
  if (layout.camera) params.set('camera', '1');
  if (layout.cameraAspect !== defaultCaptureAspect) params.set('cameraAspect', layout.cameraAspect);
}
