ALTER TABLE "label" DROP CONSTRAINT "label_color_valid";--> statement-breakpoint
UPDATE "label" SET "color" = CASE "color" WHEN 'neutral' THEN 'slate' WHEN 'violet' THEN 'purple' WHEN 'pink' THEN 'magenta' ELSE "color" END;--> statement-breakpoint
ALTER TABLE "label" ALTER COLUMN "color" SET DEFAULT 'slate';--> statement-breakpoint
ALTER TABLE "label" ADD CONSTRAINT "label_color_valid" CHECK ("label"."color" in ('blue', 'orange', 'olive', 'purple', 'rose', 'cyan', 'amber', 'slate', 'red', 'green', 'indigo', 'teal', 'sky', 'magenta'));