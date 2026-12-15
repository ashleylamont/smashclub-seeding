import { sets, eventMatches, setCharacterReports, type Db } from '@smashclub/db';
import { eq, and, or, inArray, sql } from 'drizzle-orm';
import { archiveCharacterEvidence, archiveCharacterLeaders } from '../events/archivedCharacters';
import type { NativeRuntime } from '../tournament/runtime';
import { charactersByPlayer } from './characters';

// Share one archive read across the board, previews and polling event views.
// Only evidence is cached. A player's explicit selection always wins immediately.
const cache = new WeakMap<
  NativeRuntime,
  { until: number; leaders: ReturnType<typeof readLeaders> }
>();
async function readLeaders(db: Db, runtime: NativeRuntime) {
  const rows = await db
    .select({
      id: sets.id,
      tournamentId: sets.tournamentId,
      state: sets.state,
      winner: sets.winner,
      scoresCsv: sets.scoresCsv,
      raw: sets.raw,
      p1PlayerId: sets.p1PlayerId,
      p2PlayerId: sets.p2PlayerId,
      p1ParticipantId: sets.p1ParticipantId,
      p2ParticipantId: sets.p2ParticipantId,
    })
    .from(sets)
    .where(
      and(
        eq(sets.state, 'complete'),
        or(
          sql`${sets.raw}->>'provider' = 'native'`,
          inArray(sets.id, db.select({ id: eventMatches.sourceSetId }).from(eventMatches)),
          inArray(
            sets.id,
            db
              .select({ id: setCharacterReports.matchId })
              .from(setCharacterReports)
              .where(eq(setCharacterReports.kind, 'archive')),
          ),
        ),
      ),
    );
  return archiveCharacterLeaders((await archiveCharacterEvidence(db, rows, runtime)).values());
}

async function leadersFor(db: Db, runtime: NativeRuntime) {
  const current = cache.get(runtime);
  if (current && current.until > Date.now()) return current.leaders;
  // An unavailable historical event must not block the live desk.
  const leaders = readLeaders(db, runtime).catch((error: unknown) => {
    console.warn(
      'Automatic main lookup unavailable',
      error instanceof Error ? error.name : 'Unknown',
    );
    return new Map<string, { character: string; sets: number }>();
  });
  cache.set(runtime, { until: Date.now() + 60000, leaders });
  return leaders;
}

/** Presentation only. Editors and confirmation commands must read the stored list. */
export async function displayCharacters(
  db: Db,
  ids: string[],
  runtime?: NativeRuntime,
  live?: ReadonlyMap<string, { character: string }>,
) {
  const choices = await charactersByPlayer(db, ids);
  const automatic = new Set<string>();
  const missing = ids.filter((id) => !choices.has(id));
  const leaders =
    runtime && missing.some((id) => !live?.has(id)) ? await leadersFor(db, runtime) : undefined;
  for (const id of missing) {
    const fighter = live?.get(id) ?? leaders?.get(id);
    if (fighter) {
      choices.set(id, [fighter.character]);
      automatic.add(id);
    }
  }
  return { choices, automatic };
}

export async function eventCharacterRows(
  db: Db,
  ids: string[],
  runtime: NativeRuntime | undefined,
  eventCharacters: ReadonlyMap<string, { character: string }>,
) {
  const { choices } = await displayCharacters(db, ids, runtime, eventCharacters);
  return [...choices]
    .flatMap(([playerId, slugs]) =>
      slugs.map((characterSlug, position) => ({ playerId, characterSlug, position })),
    )
    .sort((a, b) => a.position - b.position);
}
