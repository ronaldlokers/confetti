import { and, eq, sql } from 'drizzle-orm'

import type { Database } from '#server/database'
import { project } from '#server/database/schema/project'
import { isProjectMember } from '#server/services/projects/project-access'
import type { PastSprint } from '#shared/contracts/past-sprints'
import { statusEvents } from './status-events'
import { categoryOf } from '#server/services/cards/card-status'

export async function listPastSprints(database: Pick<Database, 'select' | 'execute'>, projectId: string, ownerId: string) {
  const [owned] = await database.select({ name: project.name, prefix: project.prefix, mode: project.mode })
    .from(project).where(and(eq(project.id, projectId), isProjectMember(ownerId)))
  if (!owned) return

  // Keep the sprint even when it finished empty or its last done card was reopened.
  const { rows } = await database.execute<{
    key: string
    name: string
    start_date: string | null
    completed_at: Date | null
    number: number | null
    title: string | null
    done_at: Date | null
    epic_number: number | null
    epic_title: string | null
  }>(sql`
    select s.key, s.name, s.start_date::text, s.completed_at, c.number, c.title, latest.occurred_at as done_at,
           ep.number as epic_number, ep.title as epic_title
    from section s
    left join card c on c.project_id = s.project_id and c.backlog_section = s.key and c.type = 'issue' and ${categoryOf('c')} = 'done'
    left join card ep on ep.project_id = s.project_id and ep.id = c.epic_id and ep.type = 'epic'
    left join (
      select distinct on (e.aggregate_id) e.aggregate_id, e.occurred_at, e.status
      from (${statusEvents(projectId)}) e
      order by e.aggregate_id, e.occurred_at desc, e.id desc
    ) latest on latest.aggregate_id = c.id::text and latest.status = 'done'
    where s.project_id = ${projectId} and s.sprint_state = 'completed' and s.deleted_at is null
    order by s.completed_at desc nulls last, s.id, done_at desc nulls last, c.rank`)

  const items: PastSprint[] = []
  for (const row of rows) {
    let sprint = items.at(-1)
    if (!sprint || sprint.key !== row.key) {
      sprint = {
        key: row.key,
        name: row.name,
        startDate: row.start_date,
        completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
        cards: []
      }
      items.push(sprint)
    }
    if (row.number && row.title) {
      sprint.cards.push({
        key: `${owned.prefix}-${row.number}`,
        title: row.title,
        doneAt: row.done_at ? new Date(row.done_at).toISOString() : null,
        epic: row.epic_number && row.epic_title ? { key: `${owned.prefix}-${row.epic_number}`, title: row.epic_title } : null
      })
    }
  }
  return { project: owned, items }
}
