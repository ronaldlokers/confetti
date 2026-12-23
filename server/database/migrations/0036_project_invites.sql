CREATE TABLE "project_invite" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"created_by" text,
	"role" varchar(10) NOT NULL,
	"hint" varchar(4) NOT NULL,
	"secret_hash" varchar(64) NOT NULL,
	"secret_cipher" text NOT NULL,
	"max_uses" integer NOT NULL,
	"uses" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "project_invite_secret_hash_unique" UNIQUE("secret_hash"),
	CONSTRAINT "project_invite_role_valid" CHECK ("project_invite"."role" in ('viewer', 'member')),
	CONSTRAINT "project_invite_hash_format" CHECK ("project_invite"."secret_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "project_invite_uses_valid" CHECK ("project_invite"."max_uses" >= 1 and "project_invite"."uses" >= 0 and "project_invite"."uses" <= "project_invite"."max_uses")
);
--> statement-breakpoint
ALTER TABLE "project_invite" ADD CONSTRAINT "project_invite_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_invite" ADD CONSTRAINT "project_invite_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_invite_project_id_idx" ON "project_invite" USING btree ("project_id");