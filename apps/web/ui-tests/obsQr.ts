import type { Locator } from '@playwright/test';
import jsQR from 'jsqr';

export async function readObsQr(qr: Locator) {
  // Verify the browser's downsampled output, not the encoder's full-size canvas.
  const screenshot = await qr.screenshot();
  const pixels = await qr.page().evaluate(async (png) => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d')!;
    context.drawImage(image, 0, 0);
    return {
      bytes: Array.from(context.getImageData(0, 0, image.width, image.height).data),
      width: image.width,
      height: image.height,
    };
  }, screenshot.toString('base64'));
  return jsQR(Uint8ClampedArray.from(pixels.bytes), pixels.width, pixels.height)?.data;
}
