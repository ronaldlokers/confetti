CREATE TABLE "card_type" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"level" varchar(20) NOT NULL,
	"name" varchar(40) NOT NULL,
	"plural_name" varchar(40) NOT NULL,
	"icon" varchar(40) NOT NULL,
	"color" varchar(20) NOT NULL,
	"description" text NOT NULL,
	"position" integer NOT NULL,
	"legacy_kind" varchar(20),
	CONSTRAINT "card_type_project_id_level_id_unique" UNIQUE("project_id","level","id"),
	CONSTRAINT "card_type_project_id_legacy_kind_unique" UNIQUE("project_id","legacy_kind"),
	CONSTRAINT "card_type_level_valid" CHECK ("card_type"."level" in ('issue', 'task', 'epic'))
);
--> statement-breakpoint
ALTER TABLE "card_type" ADD CONSTRAINT "card_type_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE FUNCTION "seed_card_types"("seeded_project" uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO "card_type" ("project_id", "level", "name", "plural_name", "icon", "color", "description", "position", "legacy_kind")
  VALUES
    ("seeded_project", 'epic', 'Epic', 'Epics', 'bolt', 'purple', 'A larger goal that groups other cards.', 1, NULL),
    ("seeded_project", 'issue', 'Issue', 'Issues', 'circle-dot', 'slate', 'Work that is not a story or a bug.', 2, NULL),
    ("seeded_project", 'issue', 'Story', 'Stories', 'bookmark', 'green', 'Something a user can do when it is done.', 3, 'story'),
    ("seeded_project", 'issue', 'Bug', 'Bugs', 'bug', 'red', 'Something that does not work as it should.', 4, 'bug'),
    ("seeded_project", 'task', 'Task', 'Tasks', 'square-rounded-check', 'blue', 'One step of an issue or story.', 5, NULL);
$$;--> statement-breakpoint
CREATE FUNCTION "project_default_card_types"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM "seed_card_types"(NEW."id");
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "project_default_card_types" AFTER INSERT ON "project"
FOR EACH ROW EXECUTE FUNCTION "project_default_card_types"();--> statement-breakpoint
ALTER TABLE "card" ADD COLUMN "type_id" uuid DEFAULT null;--> statement-breakpoint
CREATE FUNCTION "card_default_type"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT "id" INTO NEW."type_id" FROM "card_type"
  WHERE "project_id" = NEW."project_id" AND "level" = NEW."type" ORDER BY "position" LIMIT 1;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "card_default_type" BEFORE INSERT ON "card"
FOR EACH ROW WHEN (NEW."type_id" IS NULL) EXECUTE FUNCTION "card_default_type"();--> statement-breakpoint
SELECT "seed_card_types"("id") FROM "project";--> statement-breakpoint
UPDATE "card" SET "type_id" = "card_type"."id" FROM "card_type"
WHERE "card_type"."project_id" = "card"."project_id" AND "card_type"."level" = "card"."type"
  AND "card_type"."legacy_kind" IS NOT DISTINCT FROM "card"."issue_kind";--> statement-breakpoint
ALTER TABLE "card" ALTER COLUMN "type_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "card" ADD CONSTRAINT "card_project_id_type_type_id_fk" FOREIGN KEY ("project_id","type","type_id") REFERENCES "public"."card_type"("project_id","level","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card" DROP CONSTRAINT "card_issue_kind_check";--> statement-breakpoint
ALTER TABLE "card" DROP COLUMN "issue_kind";
