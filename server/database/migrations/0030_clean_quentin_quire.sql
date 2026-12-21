CREATE TABLE "project_status" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"name" varchar(40) NOT NULL,
	"category" varchar(11) NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_status_project_id_id_unique" UNIQUE("project_id","id"),
	CONSTRAINT "project_status_category_valid" CHECK ("project_status"."category" in ('todo', 'in_progress', 'done')),
	CONSTRAINT "project_status_name_not_blank" CHECK (length(trim("project_status"."name")) > 0),
	CONSTRAINT "project_status_position_positive" CHECK ("project_status"."position" > 0)
);
--> statement-breakpoint
ALTER TABLE "card" DROP CONSTRAINT "card_status_valid";--> statement-breakpoint
ALTER TABLE "card" ADD COLUMN "status_id" uuid DEFAULT null;--> statement-breakpoint
ALTER TABLE "project_status" ADD CONSTRAINT "project_status_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_status_project_id_name_unique" ON "project_status" USING btree ("project_id",lower("name"));--> statement-breakpoint
INSERT INTO "project_status" ("project_id", "name", "category", "position")
SELECT p."id", d."name", d."category", d."position" FROM "project" p
CROSS JOIN (VALUES ('To Do', 'todo', 1), ('In Progress', 'in_progress', 2), ('Done', 'done', 3)) AS d("name", "category", "position");--> statement-breakpoint
UPDATE "card" c SET "status_id" = s."id" FROM "project_status" s WHERE s."project_id" = c."project_id" AND s."category" = c."status";--> statement-breakpoint
ALTER TABLE "card" ALTER COLUMN "status_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "card" ADD CONSTRAINT "card_project_id_status_id_fk" FOREIGN KEY ("project_id","status_id") REFERENCES "public"."project_status"("project_id","id") ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE "card" DROP COLUMN "status";--> statement-breakpoint
CREATE FUNCTION "project_default_statuses"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "project_status" ("project_id", "name", "category", "position")
  VALUES (NEW."id", 'To Do', 'todo', 1), (NEW."id", 'In Progress', 'in_progress', 2), (NEW."id", 'Done', 'done', 3);
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "project_default_statuses" AFTER INSERT ON "project"
FOR EACH ROW EXECUTE FUNCTION "project_default_statuses"();--> statement-breakpoint
CREATE FUNCTION "card_default_status"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT "id" INTO NEW."status_id" FROM "project_status"
  WHERE "project_id" = NEW."project_id" AND "category" = 'todo' ORDER BY "position" LIMIT 1;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "card_default_status" BEFORE INSERT ON "card"
FOR EACH ROW WHEN (NEW."status_id" IS NULL) EXECUTE FUNCTION "card_default_status"();
--> statement-breakpoint
CREATE FUNCTION "project_status_keep_categories"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE kept text;
BEGIN
  FOREACH kept IN ARRAY ARRAY['todo', 'done'] LOOP
    -- A project being deleted takes its statuses with it.
    IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM "project" WHERE "id" = OLD."project_id") THEN
      RETURN OLD;
    END IF;
    IF OLD."category" = kept AND (TG_OP = 'DELETE' OR NEW."category" <> kept) AND NOT EXISTS (
      SELECT 1 FROM "project_status" WHERE "project_id" = OLD."project_id" AND "category" = kept AND "id" <> OLD."id"
    ) THEN
      RAISE EXCEPTION 'A project needs at least one % status', kept USING ERRCODE = 'check_violation';
    END IF;
  END LOOP;
  RETURN COALESCE(NEW, OLD);
END;
$$;--> statement-breakpoint
CREATE TRIGGER "project_status_keep_categories" BEFORE UPDATE OR DELETE ON "project_status"
FOR EACH ROW EXECUTE FUNCTION "project_status_keep_categories"();
