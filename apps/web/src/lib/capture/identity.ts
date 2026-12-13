import { activeHud, corner, pixel, type Side } from './captureFrame';

// Player tags stay centred under the red and blue HUD ribbons when a player
// changes fighter. Keep only the white lettering from the two tiny strips.
const tagWidth = 174;
const tagHeight = 22;
// Leave a gap between "different enough to learn" and "same tag".
const distinct = 0.75;
const match = 0.97;
const consecutive = 5;
type Tag = { ink: Uint8Array; magnitude: number };
type Pair = [Tag, Tag];
type Order = 'same' | 'swapped';

function tag(frame: Uint8ClampedArray, side: Side): Tag | undefined {
  const ink = new Uint8Array(tagWidth * tagHeight);
  let left = tagWidth;
  let right = -1;
  let energy = 0;
  for (let y = 0; y < tagHeight; y++) {
    let p = pixel(side * corner + 57, 96 + y);
    for (let x = 0; x < tagWidth; x++, p += 4) {
      const white = Math.min(frame[p], frame[p + 1], frame[p + 2]);
      const value = Math.min(90, Math.max(0, white - 120));
      ink[y * tagWidth + x] = value;
      energy += value * value;
      if (value >= 50) {
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
    }
  }
  // Reject sparse noise, white flashes and tags cut off at one end.
  const area = energy / (90 * 90);
  if (area < 50 || area > ink.length / 2 || Math.abs(left + right - tagWidth) > 12) return;
  return { ink, magnitude: Math.sqrt(energy) };
}

// Cosine similarity handles varying brightness behind the translucent nameplate.
function similarity(a: Tag, b: Tag) {
  let dot = 0;
  for (let i = 0; i < a.ink.length; i++) dot += a.ink[i] * b.ink[i];
  return dot / (a.magnitude * b.magnitude);
}

function matches([left, right]: Pair, [a, b]: Pair) {
  return similarity(left, a) >= match && similarity(right, b) >= match;
}

function orientation([left, right]: Pair, [a, b]: Pair) {
  const la = similarity(left, a);
  const rb = similarity(right, b);
  const lb = similarity(left, b);
  const ra = similarity(right, a);
  if (la >= match && rb >= match && lb <= distinct && ra <= distinct) return 'same';
  if (lb >= match && ra >= match && la <= distinct && rb <= distinct) return 'swapped';
}

/** One instance per pairing and feed. Calibrate against TO-confirmed screen order.
 * This never infers a player from a fighter, a name string or a single readable side.
 */
export class CaptureIdentity {
  private learned?: Pair;
  private sample?: Pair;
  private order?: Order;
  private count = 0;

  get ready() {
    return this.count >= consecutive;
  }

  get calibrated() {
    return Boolean(this.learned);
  }

  calibrate() {
    if (!this.ready || !this.sample) return false;
    this.learned = this.sample;
    this.order = 'same';
    return true;
  }

  nextGame() {
    this.sample = undefined;
    this.order = undefined;
    this.count = 0;
  }

  reset() {
    this.nextGame();
    this.learned = undefined;
  }

  /** Feed one fresh packed frame per sample, at approximately 5 Hz. */
  read(frame: Uint8ClampedArray | undefined): Order | undefined {
    if (!frame || !activeHud(frame)) {
      this.nextGame();
      return;
    }
    const left = tag(frame, 0);
    const right = tag(frame, 1);
    if (!left || !right || similarity(left, right) > distinct) {
      this.nextGame();
      return;
    }
    const pair: Pair = [left, right];
    const order = this.learned && orientation(pair, this.learned);
    if (!this.sample || order !== this.order || !matches(pair, this.sample)) {
      this.sample = pair;
      this.order = order;
      this.count = 1;
      return;
    }
    this.count++;
    return this.ready ? this.order : undefined;
  }
}
