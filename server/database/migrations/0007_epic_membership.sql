ALTER TABLE "card" ADD COLUMN "epic_id" uuid;--> statement-breakpoint
ALTER TABLE "card" ADD CONSTRAINT "card_project_id_id_unique" UNIQUE("project_id","id");--> statement-breakpoint
ALTER TABLE "card" ADD CONSTRAINT "card_project_id_epic_id_fk" FOREIGN KEY ("project_id","epic_id") REFERENCES "public"."card"("project_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "card_project_id_epic_id_rank_index" ON "card" USING btree ("project_id","epic_id","rank") WHERE "card"."epic_id" is not null;--> statement-breakpoint
ALTER TABLE "card" ADD CONSTRAINT "card_epic_membership_valid" CHECK ("card"."epic_id" is null or ("card"."type" = 'issue' and "card"."epic_id" <> "card"."id"));