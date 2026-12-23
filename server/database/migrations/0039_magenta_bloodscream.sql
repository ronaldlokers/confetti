CREATE TABLE "card_assignee" (
	"project_id" uuid NOT NULL,
	"card_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "card_assignee_pk" PRIMARY KEY("card_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "card_assignee" ADD CONSTRAINT "card_assignee_card_fk" FOREIGN KEY ("project_id","card_id") REFERENCES "public"."card"("project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_assignee" ADD CONSTRAINT "card_assignee_member_fk" FOREIGN KEY ("project_id","user_id") REFERENCES "public"."project_member"("project_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "card_assignee_project_user_index" ON "card_assignee" USING btree ("project_id","user_id");