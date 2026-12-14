-- Stop before changing anything when two projects share a prefix: list them, so one can get a new prefix
-- (README, "Duplicate project prefixes") and the upgrade can run again.
DO $$
DECLARE
  duplicates text;
BEGIN
  SELECT string_agg(format('%s: %s', "prefix", projects), '; ' ORDER BY "prefix") INTO duplicates
  FROM (
    SELECT "prefix", string_agg(format('%s (%s)', "id", "name"), ', ' ORDER BY "created_at") AS projects
    FROM "project"
    GROUP BY "prefix"
    HAVING count(*) > 1
  ) AS duplicate;

  IF duplicates IS NOT NULL THEN
    RAISE EXCEPTION 'Project prefixes must be unique. Give all but one of these projects a new prefix, then start again: %', duplicates;
  END IF;
END $$;--> statement-breakpoint
DROP INDEX "project_owner_id_prefix_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "project_prefix_unique" ON "project" USING btree ("prefix");
