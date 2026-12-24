import { sql } from 'drizzle-orm'

import type { Database } from '#server/database'

/**
 * Fixtures insert project rows directly; this gives each one its owner's Owner membership, as createProject does.
 * Key-share locks keep a project that another test file deletes at this moment from breaking the insert,
 * and the fixed order keeps two files that run this at the same moment from waiting for each other.
 */
export async function syncProjectOwners(database: Pick<Database, 'execute'>) {
  await database.execute(sql`insert into project_member (project_id, user_id, role)
    select p.id, p.owner_id, 'owner' from project p
    where not exists (select 1 from project_member m where m.project_id = p.id and m.user_id = p.owner_id)
    order by p.id for key share of p
    on conflict do nothing`)
}
