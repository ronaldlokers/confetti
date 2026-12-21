CREATE TABLE "card_link" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"source" uuid NOT NULL,
	"target" uuid NOT NULL,
	"kind" text NOT NULL,
	CONSTRAINT "card_link_source_target_kind_unique" UNIQUE("source","target","kind"),
	CONSTRAINT "link_distinct" CHECK ("card_link"."source" <> "card_link"."target"),
	CONSTRAINT "link_kind" CHECK ("card_link"."kind" in ('blocks','duplicates','relates_to')),
	CONSTRAINT "link_symmetric_order" CHECK ("card_link"."kind" <> 'relates_to' or "card_link"."source" < "card_link"."target")
);
--> statement-breakpoint
ALTER TABLE "card_link" ADD CONSTRAINT "card_link_project_id_source_card_project_id_id_fk" FOREIGN KEY ("project_id","source") REFERENCES "public"."card"("project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_link" ADD CONSTRAINT "card_link_project_id_target_card_project_id_id_fk" FOREIGN KEY ("project_id","target") REFERENCES "public"."card"("project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "link_target_idx" ON "card_link" USING btree ("target","kind");