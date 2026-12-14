ALTER TABLE "project" ADD COLUMN "last_card_number" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Never hand out a number again: start at the highest one a live card or a recorded event ever used.
UPDATE "project" SET "last_card_number" = greatest(
  coalesce((SELECT max("card"."number") FROM "card" WHERE "card"."project_id" = "project"."id"), 0),
  coalesce((
    SELECT max(substring("domain_event"."payload"->>'key' from '^[A-Za-z0-9]+-([0-9]{1,9})$')::integer)
    FROM "domain_event"
    WHERE "domain_event"."project_id" = "project"."id" AND "domain_event"."aggregate_type" = 'card'
  ), 0)
);
