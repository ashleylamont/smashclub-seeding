CREATE TABLE "crowd_pick_plans" (
	"event_plan_id" uuid PRIMARY KEY NOT NULL
);
--> statement-breakpoint
ALTER TABLE "player_claims" ADD COLUMN "crowd_picks_visible" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "crowd_pick_plans" ADD CONSTRAINT "crowd_pick_plans_event_plan_id_native_live_handoffs_event_plan_id_fk" FOREIGN KEY ("event_plan_id") REFERENCES "public"."native_live_handoffs"("event_plan_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "player_claims" ADD CONSTRAINT "player_claims_crowd_picks_approved" CHECK (not "player_claims"."crowd_picks_visible" or "player_claims"."status" = 'approved');
