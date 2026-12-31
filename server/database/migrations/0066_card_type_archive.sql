ALTER TABLE "card_type" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "card_type_project_id_name_unique" ON "card_type" USING btree ("project_id",lower("name"));--> statement-breakpoint
CREATE OR REPLACE FUNCTION "card_default_type"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT "id" INTO NEW."type_id" FROM "card_type"
  WHERE "project_id" = NEW."project_id" AND "level" = NEW."type" AND "archived_at" IS NULL ORDER BY "position" LIMIT 1;
  RETURN NEW;
END;
$$;
