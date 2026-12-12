import { createContext } from 'react';
import type { LadderField } from './ladderProgress';
export const LadderBrowseContext = createContext<{
  field: LadderField;
  browse: number | undefined;
  select: (round: number | undefined) => void;
} | null>(null);
