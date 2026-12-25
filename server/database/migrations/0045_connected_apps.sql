CREATE TABLE "connected_app" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"client_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "connected_app_user_client_unique" UNIQUE("user_id","client_id")
);
--> statement-breakpoint
CREATE TABLE "connected_app_project" (
	"connected_app_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"read" boolean NOT NULL,
	"write" boolean NOT NULL,
	CONSTRAINT "connected_app_project_connected_app_id_project_id_pk" PRIMARY KEY("connected_app_id","project_id"),
	CONSTRAINT "connected_app_project_has_capability" CHECK ("connected_app_project"."read" or "connected_app_project"."write")
);
--> statement-breakpoint
ALTER TABLE "connected_app" ADD CONSTRAINT "connected_app_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connected_app" ADD CONSTRAINT "connected_app_client_id_oauth_client_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."oauth_client"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connected_app_project" ADD CONSTRAINT "connected_app_project_connected_app_id_connected_app_id_fk" FOREIGN KEY ("connected_app_id") REFERENCES "public"."connected_app"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connected_app_project" ADD CONSTRAINT "connected_app_project_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;