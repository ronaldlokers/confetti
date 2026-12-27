CREATE TABLE "pull_request_rule_from" (
	"project_id" uuid NOT NULL,
	"event" varchar(6) NOT NULL,
	"status_id" uuid NOT NULL,
	CONSTRAINT "pull_request_rule_from_project_id_event_status_id_pk" PRIMARY KEY("project_id","event","status_id")
);
--> statement-breakpoint
ALTER TABLE "pull_request_rule_from" ADD CONSTRAINT "pull_request_rule_from_rule_fk" FOREIGN KEY ("project_id","event") REFERENCES "public"."pull_request_rule"("project_id","event") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pull_request_rule_from" ADD CONSTRAINT "pull_request_rule_from_status_fk" FOREIGN KEY ("project_id","status_id") REFERENCES "public"."project_status"("project_id","id") ON DELETE cascade ON UPDATE no action;