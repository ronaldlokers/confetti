CREATE TABLE "connector_delivery" (
	"connector_id" varchar(50) NOT NULL,
	"id" varchar(200) NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connector_delivery_connector_id_id_pk" PRIMARY KEY("connector_id","id")
);
--> statement-breakpoint
CREATE TABLE "card_pull_request" (
	"card_id" uuid NOT NULL,
	"pull_request_id" uuid NOT NULL,
	"drives" boolean NOT NULL,
	CONSTRAINT "card_pull_request_card_id_pull_request_id_pk" PRIMARY KEY("card_id","pull_request_id")
);
--> statement-breakpoint
CREATE TABLE "pull_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"repository_id" uuid NOT NULL,
	"external_id" varchar(100) NOT NULL,
	"number" integer NOT NULL,
	"url" text NOT NULL,
	"title" text NOT NULL,
	"branch" text NOT NULL,
	"state" text NOT NULL,
	"updated_at" timestamp with time zone NOT NULL,
	CONSTRAINT "pull_request_unique" UNIQUE("repository_id","external_id"),
	CONSTRAINT "pull_request_state" CHECK ("pull_request"."state" in ('draft','open','merged','closed'))
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "connector_id" varchar(50);--> statement-breakpoint
ALTER TABLE "card_pull_request" ADD CONSTRAINT "card_pull_request_card_id_card_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."card"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "card_pull_request" ADD CONSTRAINT "card_pull_request_pull_request_id_pull_request_id_fk" FOREIGN KEY ("pull_request_id") REFERENCES "public"."pull_request"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pull_request" ADD CONSTRAINT "pull_request_repository_id_connected_repository_id_fk" FOREIGN KEY ("repository_id") REFERENCES "public"."connected_repository"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "card_pull_request_pull_request_idx" ON "card_pull_request" USING btree ("pull_request_id");--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_connector_id_unique" UNIQUE("connector_id");