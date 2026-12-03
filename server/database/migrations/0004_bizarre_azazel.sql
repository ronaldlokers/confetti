DROP INDEX "card_project_id_idx";--> statement-breakpoint
ALTER TABLE "card" ADD COLUMN "number" integer;--> statement-breakpoint
ALTER TABLE "card" ADD COLUMN "rank" integer;--> statement-breakpoint
WITH "ranked_card" AS (
	SELECT "id", row_number() OVER (PARTITION BY "project_id" ORDER BY "created_at", "id")::integer AS "position"
	FROM "card"
)
UPDATE "card"
SET "number" = "ranked_card"."position", "rank" = "ranked_card"."position"
FROM "ranked_card"
WHERE "card"."id" = "ranked_card"."id";--> statement-breakpoint
ALTER TABLE "card" ALTER COLUMN "number" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "card" ALTER COLUMN "rank" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "card_project_id_number_unique" ON "card" USING btree ("project_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "card_project_id_rank_unique" ON "card" USING btree ("project_id","rank");--> statement-breakpoint
ALTER TABLE "card" ADD CONSTRAINT "card_number_positive" CHECK ("card"."number" > 0);--> statement-breakpoint
ALTER TABLE "card" ADD CONSTRAINT "card_rank_positive" CHECK ("card"."rank" > 0);
