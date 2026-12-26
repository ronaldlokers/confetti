CREATE TABLE "connected_repository" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connector_id" varchar(50) NOT NULL,
	"project_id" uuid NOT NULL,
	"external_id" varchar(100) NOT NULL,
	"name" varchar(300) NOT NULL,
	"url" text NOT NULL,
	"connected_by_id" text,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disconnected_at" timestamp with time zone,
	CONSTRAINT "connected_repository_unique" UNIQUE("project_id","connector_id","external_id")
);
--> statement-breakpoint
ALTER TABLE "connected_repository" ADD CONSTRAINT "connected_repository_project_id_project_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."project"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connected_repository" ADD CONSTRAINT "connected_repository_connected_by_id_user_id_fk" FOREIGN KEY ("connected_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;