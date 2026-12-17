import { z } from 'zod'

import { PROJECT_MODES } from '../constants/project'
import { createProjectSchema } from '../contracts/project'

export const projectCreatedEventSchema = z.strictObject({
  id: z.uuid(),
  type: z.literal('project.created'),
  version: z.literal(1),
  actorId: z.string().min(1),
  projectId: z.uuid(),
  aggregateType: z.literal('project'),
  aggregateId: z.uuid(),
  payload: createProjectSchema,
  occurredAt: z.date()
})

export const projectBoardSectionChangedEventSchema = z.strictObject({
  id: z.uuid(),
  type: z.literal('project.board_section_changed'),
  version: z.literal(1),
  actorId: z.string().min(1),
  projectId: z.uuid(),
  aggregateType: z.literal('project'),
  aggregateId: z.uuid(),
  payload: z.strictObject({
    previousKey: z.string().min(1).max(36),
    previousName: z.string().min(1).max(100),
    key: z.string().min(1).max(36),
    name: z.string().min(1).max(100)
  }),
  occurredAt: z.date()
})

export const projectModeChangedEventSchema = z.strictObject({
  id: z.uuid(),
  type: z.literal('project.mode_changed'),
  version: z.literal(1),
  actorId: z.string().min(1),
  projectId: z.uuid(),
  aggregateType: z.literal('project'),
  aggregateId: z.uuid(),
  payload: z.strictObject({ previousMode: z.enum(PROJECT_MODES), mode: z.enum(PROJECT_MODES) }),
  occurredAt: z.date()
})

export const projectRenamedEventSchema = z.strictObject({
  id: z.uuid(),
  type: z.literal('project.renamed'),
  version: z.literal(1),
  actorId: z.string().min(1),
  projectId: z.uuid(),
  aggregateType: z.literal('project'),
  aggregateId: z.uuid(),
  payload: z.strictObject({ name: z.string().min(1).max(100), previousName: z.string().min(1).max(100) }),
  occurredAt: z.date()
})

const projectArchiveEventFields = {
  id: z.uuid(),
  version: z.literal(1),
  actorId: z.string().min(1),
  projectId: z.uuid(),
  aggregateType: z.literal('project'),
  aggregateId: z.uuid(),
  payload: z.strictObject({}),
  occurredAt: z.date()
}

export const projectArchivedEventSchema = z.strictObject({ ...projectArchiveEventFields, type: z.literal('project.archived') })
export const projectRestoredEventSchema = z.strictObject({ ...projectArchiveEventFields, type: z.literal('project.restored') })

export type ProjectCreatedEvent = z.output<typeof projectCreatedEventSchema>
