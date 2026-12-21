ALTER TABLE "card_link" DROP CONSTRAINT "card_link_project_id_source_card_project_id_id_fk";
--> statement-breakpoint
ALTER TABLE "card_link" DROP CONSTRAINT "card_link_project_id_target_card_project_id_id_fk";
--> statement-breakpoint
-- Links whose card is gone (left by cleanups that skip triggers) would fail the new keys.
DELETE FROM "card_link" WHERE NOT EXISTS (SELECT 1 FROM "card" WHERE "card"."id" = "card_link"."source") OR NOT EXISTS (SELECT 1 FROM "card" WHERE "card"."id" = "card_link"."target");--> statement-breakpoint
ALTER TABLE "card_link" ADD CONSTRAINT "card_link_source_card_id_fk" FOREIGN KEY ("source") REFERENCES "public"."card"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_link" ADD CONSTRAINT "card_link_target_card_id_fk" FOREIGN KEY ("target") REFERENCES "public"."card"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_link" DROP COLUMN "project_id";