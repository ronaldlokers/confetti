CREATE TABLE "card" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"title" varchar(200) NOT NULL,
	"description" text,
	"backlog_section" varchar(20) DEFAULT 'inbox' NOT NULL,
	"status" varchar(20) DEFAULT 'todo' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "card_title_not_blank" CHECK (length(trim("card"."title")) > 0),
	CONSTRAINT "card_backlog_section_valid" CHECK ("card"."backlog_section" in ('inbox', 'refined', 'ready')),
	CONSTRAINT "card_status_valid" CHECK ("card"."status" in ('todo', 'in_progress', 'done'))
);
--> statement-breakpoint
ALTER TABLE "card" ADD CONSTRAINT "card_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "card_project_id_idx" ON "card" USING btree ("project_id");