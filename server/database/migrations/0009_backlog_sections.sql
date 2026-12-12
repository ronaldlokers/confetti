CREATE TABLE "section" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"key" varchar(36) NOT NULL,
	"name" varchar(100) NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "section_project_id_key_unique" UNIQUE("project_id","key")
);
--> statement-breakpoint
ALTER TABLE "card" DROP CONSTRAINT "card_backlog_section_valid";--> statement-breakpoint
ALTER TABLE "card" ALTER COLUMN "backlog_section" SET DATA TYPE varchar(36);--> statement-breakpoint
ALTER TABLE "card" ALTER COLUMN "backlog_section" SET DEFAULT 'inbox';--> statement-breakpoint
ALTER TABLE "section" ADD CONSTRAINT "section_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
INSERT INTO "section" ("project_id", "key", "name", "position")
SELECT "project"."id", "default_section"."key", "default_section"."name", "default_section"."position"
FROM "project"
CROSS JOIN (VALUES ('ready', 'Ready', 0), ('refined', 'Refined', 1), ('inbox', 'Inbox', 2)) AS "default_section"("key", "name", "position");--> statement-breakpoint
ALTER TABLE "card" ADD CONSTRAINT "card_project_id_backlog_section_fk" FOREIGN KEY ("project_id","backlog_section") REFERENCES "public"."section"("project_id","key") ON DELETE restrict ON UPDATE restrict;