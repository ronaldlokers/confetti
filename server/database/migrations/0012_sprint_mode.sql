ALTER TABLE "project" ADD COLUMN "mode" varchar(10) DEFAULT 'kanban' NOT NULL;--> statement-breakpoint
ALTER TABLE "section" ADD COLUMN "type" varchar(10) DEFAULT 'list' NOT NULL;--> statement-breakpoint
ALTER TABLE "section" ADD COLUMN "sprint_state" varchar(10);--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_mode_valid" CHECK ("project"."mode" in ('kanban', 'sprints'));--> statement-breakpoint
ALTER TABLE "section" ADD CONSTRAINT "section_type_valid" CHECK ("section"."type" in ('list', 'sprint'));--> statement-breakpoint
ALTER TABLE "section" ADD CONSTRAINT "section_sprint_state_valid" CHECK (("section"."type" = 'sprint' and "section"."sprint_state" is not null and "section"."sprint_state" in ('planned', 'active', 'completed')) or ("section"."type" = 'list' and "section"."sprint_state" is null));