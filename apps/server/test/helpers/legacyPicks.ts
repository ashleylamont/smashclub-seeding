import type { Db } from '@smashclub/db';
import { vi } from 'vitest';
import { stageNativeBaseline } from '../../src/tournament/baseline';
import { Baseline } from '../../src/tournament/schemas';
import { nativeAdmin } from './nativeLiveFixture';

// Simulate the previous writer. Once inserted the handoff is immutable.
export async function stageLegacyPicks(db: Db, planId: string) {
  const parse = Baseline.parse;
  const legacy = vi.spyOn(Baseline, 'parse').mockImplementationOnce((raw) => {
    const baseline = parse(raw);
    delete baseline.crowdRules;
    return baseline;
  });
  try {
    await stageNativeBaseline(db, nativeAdmin, planId);
  } finally {
    legacy.mockRestore();
  }
}
