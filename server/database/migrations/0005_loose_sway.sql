ALTER TABLE "card" ADD COLUMN "type" varchar(20) DEFAULT 'issue' NOT NULL;--> statement-breakpoint
ALTER TABLE "card" ADD COLUMN "parent_card_id" uuid;--> statement-breakpoint
ALTER TABLE "card" ADD COLUMN "task_rank" integer;--> statement-breakpoint
ALTER TABLE "card" ADD CONSTRAINT "card_parent_card_id_card_id_fk" FOREIGN KEY ("parent_card_id") REFERENCES "public"."card"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "card_parent_id_task_rank_unique" ON "card" USING btree ("parent_card_id","task_rank");--> statement-breakpoint
ALTER TABLE "card" ADD CONSTRAINT "card_task_rank_positive" CHECK ("card"."task_rank" is null or "card"."task_rank" > 0);--> statement-breakpoint
ALTER TABLE "card" ADD CONSTRAINT "card_type_parent_valid" CHECK (("card"."type" = 'task' and "card"."parent_card_id" is not null) or ("card"."type" <> 'task' and "card"."parent_card_id" is null));--> statement-breakpoint
ALTER TABLE "card" ADD CONSTRAINT "card_type_valid" CHECK ("card"."type" in ('issue', 'task', 'epic'));