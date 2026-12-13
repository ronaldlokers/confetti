ALTER TABLE "section" ADD COLUMN "start_date" date;--> statement-breakpoint
ALTER TABLE "section" ADD COLUMN "end_date" date;--> statement-breakpoint
CREATE UNIQUE INDEX "section_one_active_sprint" ON "section" USING btree ("project_id") WHERE "section"."sprint_state" = 'active';