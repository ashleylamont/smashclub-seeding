ALTER TABLE "player_claims" ALTER COLUMN "crowd_picks_visible" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "player_claims" ALTER COLUMN "crowd_picks_visible" DROP NOT NULL;--> statement-breakpoint
-- The old false value covered both the default and an explicit opt-out. Keep
-- it for accounts with prior picks so upgrading never publishes private play.
DO $$
BEGIN
  IF to_regclass('native_act.events') IS NULL THEN
    UPDATE "player_claims" SET "crowd_picks_visible" = NULL
    WHERE "crowd_picks_visible" = false;
    RETURN;
  END IF;

  WITH prior_pickers AS (
    SELECT "data"->>'actorId' AS "user_id"
    FROM "native_act"."events"
    WHERE "name" IN ('CrowdPickRecordedV1', 'CrowdStakeRecordedV1')
    UNION
    SELECT pick->>'actorId'
    FROM "native_act"."events"
    CROSS JOIN LATERAL jsonb_array_elements("data"->'crowdPicks') AS pick
    WHERE "name" = 'LegacyStateImportedV1'
  )
  UPDATE "player_claims" AS claim SET "crowd_picks_visible" = NULL
  WHERE claim."crowd_picks_visible" = false
    AND NOT EXISTS (SELECT 1 FROM prior_pickers WHERE "user_id" = claim."user_id");
END $$;
