CREATE TABLE "card_watch" (
	"project_id" uuid NOT NULL,
	"card_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"watching" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "card_watch_pk" PRIMARY KEY("card_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "card_watch" ADD CONSTRAINT "card_watch_card_fk" FOREIGN KEY ("project_id","card_id") REFERENCES "public"."card"("project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_watch" ADD CONSTRAINT "card_watch_member_fk" FOREIGN KEY ("project_id","user_id") REFERENCES "public"."project_member"("project_id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "card_watch_project_user_index" ON "card_watch" USING btree ("project_id","user_id");