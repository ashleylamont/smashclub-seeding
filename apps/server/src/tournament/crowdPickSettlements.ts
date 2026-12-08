import type { Store } from '@rotorsoft/act';
import { crowdPickPlans, eventPlans, nativeLiveHandoffs, type Db } from '@smashclub/db';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { settledPublicCrowdPicks } from './crowdPicks';
import { publicPickActivity } from './publicCrowdPicks';
import type { TournamentState } from './schemas';

interface PickSettlement {
  planId: string;
  picks: ReturnType<typeof settledPublicCrowdPicks>;
  activity: ReturnType<typeof publicPickActivity>;
}

type CrowdPickHead = {
  planId: string;
  id: number;
};

export type ReadCrowdPickHeads = () => Promise<CrowdPickHead[]>;

export async function storeCrowdPickHeads(
  db: Db,
  store: Store,
  streamFor: (planId: string) => string,
) {
  const plans = await db
    .select({ id: crowdPickPlans.eventPlanId })
    .from(crowdPickPlans)
    .innerJoin(eventPlans, eq(crowdPickPlans.eventPlanId, eventPlans.id))
    .where(and(isNull(eventPlans.deletedAt), isNull(eventPlans.resultsWithdrawnAt)));
  if (!plans.length) return [];
  const heads = await store.query_stats(plans.map(({ id }) => streamFor(id)));
  return plans.flatMap(({ id: planId }) => {
    const head = heads.get(streamFor(planId))?.head;
    return head ? [{ planId, id: head.id }] : [];
  });
}

export async function postgresCrowdPickHeads(
  db: Db,
  storage: { schema: string; table: string },
  streamPrefix: string,
) {
  // Act-PG's stats API loads full event payloads. Seek each relevant stream's
  // (stream, version) index and return only its head ID.
  const result = await db.execute<CrowdPickHead>(sql`
    select ${crowdPickPlans.eventPlanId} as "planId", head.id
    from ${crowdPickPlans}
    inner join ${eventPlans} on ${crowdPickPlans.eventPlanId} = ${eventPlans.id}
    cross join lateral (
      select id
      from ${sql.identifier(storage.schema)}.${sql.identifier(storage.table)}
      where stream = ${streamPrefix} || ${crowdPickPlans.eventPlanId}::text
      order by version desc
      limit 1
    ) head
    where ${eventPlans.deletedAt} is null and ${eventPlans.resultsWithdrawnAt} is null
  `);
  return (result as unknown as { rows: CrowdPickHead[] }).rows;
}

/** Recover any already-recorded picks from before the registry was introduced. */
export async function registerRecordedCrowdPickPlans(db: Db, store: Store) {
  const limit = 1000;
  let after = -1;
  let read: number;
  do {
    const ids = new Set<string>();
    read = await store.query(
      ({ id, stream }) => {
        ids.add(stream.slice('native:'.length));
        after = id;
      },
      { stream: '^native:', names: ['CrowdPickRecordedV1', 'CrowdStakeRecordedV1'], limit, after },
    );
    if (ids.size) {
      await db
        .insert(crowdPickPlans)
        .select(
          db
            .select({ eventPlanId: nativeLiveHandoffs.eventPlanId })
            .from(nativeLiveHandoffs)
            .where(inArray(nativeLiveHandoffs.eventPlanId, [...ids])),
        )
        .onConflictDoNothing();
    }
  } while (read === limit);
}

export function createCrowdPickSettlementReader(
  readHeads: ReadCrowdPickHeads,
  load: (planId: string) => Promise<{ id: number; state: TournamentState }>,
) {
  const summaries = new Map<string, PickSettlement & { head: number }>();
  return async function readSettlements() {
    // Check only registered heads and fold only new or changed streams.
    // An authoritative correction or privacy change invalidates the summary.
    const settlements: PickSettlement[] = [];
    for (const { planId, id: head } of await readHeads()) {
      let summary = summaries.get(planId);
      if (!summary || summary.head < head) {
        const current = await load(planId);
        summary = {
          planId,
          head: current.id,
          picks: settledPublicCrowdPicks(current.state),
          activity: publicPickActivity(current.state),
        };
        const cached = summaries.get(planId);
        if (!cached || cached.head <= summary.head) summaries.set(planId, summary);
      }
      settlements.push(summary);
    }
    return settlements;
  };
}
