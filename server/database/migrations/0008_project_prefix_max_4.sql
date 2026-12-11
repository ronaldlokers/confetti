ALTER TABLE "project" DROP CONSTRAINT "project_prefix_format";--> statement-breakpoint
ALTER TABLE "project" ALTER COLUMN "prefix" SET DATA TYPE varchar(4);--> statement-breakpoint
ALTER TABLE "project" ADD CONSTRAINT "project_prefix_format" CHECK ("project"."prefix" ~ '^[A-Z][A-Z0-9]{1,3}$');