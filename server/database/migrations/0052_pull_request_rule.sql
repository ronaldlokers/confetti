CREATE TABLE "pull_request_rule" (
	"project_id" uuid NOT NULL,
	"event" varchar(6) NOT NULL,
	"status_id" uuid NOT NULL,
	CONSTRAINT "pull_request_rule_project_id_event_pk" PRIMARY KEY("project_id","event"),
	CONSTRAINT "pull_request_rule_event_valid" CHECK ("pull_request_rule"."event" in ('opened', 'merged'))
);
--> statement-breakpoint
ALTER TABLE "pull_request_rule" ADD CONSTRAINT "pull_request_rule_project_id_status_id_project_status_project_id_id_fk" FOREIGN KEY ("project_id","status_id") REFERENCES "public"."project_status"("project_id","id") ON DELETE cascade ON UPDATE no action;