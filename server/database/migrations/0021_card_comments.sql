CREATE TABLE "card_comment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"card_id" uuid NOT NULL,
	"author_id" text NOT NULL,
	"latest_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by_id" text,
	CONSTRAINT "card_comment_latest_version_positive" CHECK ("card_comment"."latest_version" > 0),
	CONSTRAINT "card_comment_deletion_complete" CHECK (("card_comment"."deleted_at" is null) = ("card_comment"."deleted_by_id" is null))
);
--> statement-breakpoint
CREATE TABLE "card_comment_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"comment_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"body" text NOT NULL,
	"editor_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "card_comment_version_comment_id_version_unique" UNIQUE("comment_id","version"),
	CONSTRAINT "card_comment_version_positive" CHECK ("card_comment_version"."version" > 0),
	CONSTRAINT "card_comment_version_body_not_blank" CHECK ("card_comment_version"."body" ~ '[^[:space:]]'),
	CONSTRAINT "card_comment_version_body_max_length" CHECK (char_length("card_comment_version"."body") <= 10000)
);
--> statement-breakpoint
ALTER TABLE "card_comment" ADD CONSTRAINT "card_comment_card_id_card_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."card"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_comment" ADD CONSTRAINT "card_comment_author_id_user_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_comment" ADD CONSTRAINT "card_comment_deleted_by_id_user_id_fk" FOREIGN KEY ("deleted_by_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_comment_version" ADD CONSTRAINT "card_comment_version_editor_id_user_id_fk" FOREIGN KEY ("editor_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_comment_version" ADD CONSTRAINT "card_comment_version_comment_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."card_comment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "card_comment_card_id_created_at_index" ON "card_comment" USING btree ("card_id","created_at");--> statement-breakpoint
CREATE FUNCTION "card_comment_version_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'card_comment_version rows are append-only';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "card_comment_version_no_update" BEFORE UPDATE ON "card_comment_version" FOR EACH ROW EXECUTE FUNCTION "card_comment_version_append_only"();
