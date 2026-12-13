CREATE TABLE "personal_access_token" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text NOT NULL,
	"name" varchar(100) NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "personal_access_token_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "personal_access_token_hash_format" CHECK ("personal_access_token"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "personal_access_token_name_not_blank" CHECK (length(trim("personal_access_token"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "token_project" (
	"token_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"read" boolean NOT NULL,
	"write" boolean NOT NULL,
	CONSTRAINT "token_project_token_id_project_id_pk" PRIMARY KEY("token_id","project_id"),
	CONSTRAINT "token_project_has_capability" CHECK ("token_project"."read" or "token_project"."write")
);
--> statement-breakpoint
ALTER TABLE "personal_access_token" ADD CONSTRAINT "personal_access_token_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "token_project" ADD CONSTRAINT "token_project_token_id_personal_access_token_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."personal_access_token"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "token_project" ADD CONSTRAINT "token_project_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "personal_access_token_owner_idx" ON "personal_access_token" USING btree ("owner_id");