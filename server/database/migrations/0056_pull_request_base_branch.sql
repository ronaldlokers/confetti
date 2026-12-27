ALTER TABLE "pull_request_rule" ADD COLUMN "merged_into" varchar(7) DEFAULT 'default' NOT NULL;--> statement-breakpoint
ALTER TABLE "pull_request_rule" ADD COLUMN "merged_branches" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "pull_request" ADD COLUMN "base" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "pull_request" ADD COLUMN "default_branch" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "pull_request_rule" ADD CONSTRAINT "pull_request_rule_merged_into_valid" CHECK ("pull_request_rule"."merged_into" in ('default', 'any', 'named'));