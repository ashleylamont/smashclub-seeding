/** Circle rounds: every pair once per meeting, alternating sides on return meetings. */
export function buildRoundRobin(entrantIds: readonly string[], meetings = 1) {
  if (!Number.isSafeInteger(meetings) || meetings < 1)
    throw new Error('Round-robin meetings must be a positive integer.');
  if (new Set(entrantIds).size !== entrantIds.length)
    throw new Error('A round robin cannot contain duplicate entrants.');
  const matches: {
    round: number;
    slot: number;
    meeting: number;
    player1Id: string;
    player2Id: string;
  }[] = [];
  if (entrantIds.length < 2) return matches;
  for (let meeting = 1; meeting <= meetings; meeting++) {
    const ring: (string | null)[] = [...entrantIds];
    if (ring.length % 2) ring.push(null);
    for (let round = 1; round < ring.length; round++) {
      for (let slot = 0; slot < ring.length / 2; slot++) {
        const a = ring[slot],
          b = ring[ring.length - slot - 1];
        if (a === null || b === null) continue;
        matches.push({
          round: (meeting - 1) * (ring.length - 1) + round,
          slot,
          meeting,
          player1Id: meeting % 2 ? a! : b!,
          player2Id: meeting % 2 ? b! : a!,
        });
      }
      ring.splice(1, 0, ring.pop()!);
    }
  }
  return matches;
}
