export type { CaptureFrame, CapturePacket } from '@smashclub/shared';
export type Highlight = {
  id: string;
  text: string;
  kind: 'stock' | 'burst' | 'win' | 'trade' | 'rally' | 'hold';
};
