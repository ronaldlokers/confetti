LOCK TABLE "card" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
-- Assign the siblings' existing rank slots in their old task order.
CREATE TEMP TABLE "card_rank_migration" ON COMMIT DROP AS
WITH siblings AS (
  SELECT "id", "project_id", "parent_card_id", "rank",
    row_number() OVER (PARTITION BY "project_id", "parent_card_id" ORDER BY "rank") AS slot,
    row_number() OVER (PARTITION BY "project_id", "parent_card_id" ORDER BY "task_rank" NULLS LAST, "rank") AS task_position
  FROM "card" WHERE "parent_card_id" IS NOT NULL
), project_ranks AS (
  SELECT "project_id", max("rank") AS highest FROM "card" GROUP BY "project_id"
)
SELECT task."id", slot."rank" AS new_rank,
  project_ranks.highest + row_number() OVER (PARTITION BY task."project_id" ORDER BY task."id") AS temporary_rank
FROM siblings AS task
JOIN siblings AS slot ON slot."project_id" = task."project_id"
  AND slot."parent_card_id" = task."parent_card_id" AND slot.slot = task.task_position
JOIN project_ranks ON project_ranks."project_id" = task."project_id"
WHERE task."rank" <> slot."rank";--> statement-breakpoint
-- Stage changed rows above the project's highest rank to avoid unique-index collisions.
UPDATE "card" SET "rank" = mapping.temporary_rank
FROM "card_rank_migration" AS mapping WHERE "card"."id" = mapping."id";--> statement-breakpoint
UPDATE "card" SET "rank" = mapping.new_rank
FROM "card_rank_migration" AS mapping WHERE "card"."id" = mapping."id";--> statement-breakpoint
ALTER TABLE "card" DROP CONSTRAINT "card_task_rank_positive";--> statement-breakpoint
DROP INDEX "card_parent_id_task_rank_unique";--> statement-breakpoint
CREATE INDEX "card_parent_id_rank_index" ON "card" USING btree ("parent_card_id","rank");--> statement-breakpoint
ALTER TABLE "card" DROP COLUMN "task_rank";