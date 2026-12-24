import { z } from 'zod'

import { apiErrorSchema } from '#shared/contracts/api-error'
import {
  boardCardsQuerySchema, cardDetailResponseSchema, cardLinkChangeResponseSchema, cardLinkListResponseSchema, cardLinkSchema,
  cardListQuerySchema, cardListResponseSchema, cardReferenceListResponseSchema, cardReferenceResponseSchema, cardReferencesQuerySchema,
  cardResponseSchema, cardSearchQuerySchema, cardSummaryResponseSchema, createCardSchema, createEpicSchema, createLinkSchema,
  createTaskSchema, epicListQuerySchema, epicListResponseSchema, epicSummaryResponseSchema, moveBacklogCardsResponseSchema,
  moveBacklogCardsSchema, moveCardSchema, moveTaskSchema, updateCardEpicSchema, updateCardSchema
} from '#shared/contracts/card'
import { cardTimelineEventSchema, cardTimelineResponseSchema } from '#shared/contracts/card-timeline'
import { commentListResponseSchema, commentResponseSchema, createCommentSchema } from '#shared/contracts/comment'
import { labelCreateInputSchema, labelListQuerySchema, labelListResponseSchema, labelResponseSchema, labelUpdateInputSchema } from '#shared/contracts/label'

/** The contracts under components/schemas, by name. A response and a request never share a name. */
export const responseSchemas = {
  Card: cardResponseSchema,
  CardDetail: cardDetailResponseSchema,
  CardSummary: cardSummaryResponseSchema,
  CardList: cardListResponseSchema,
  CardReference: cardReferenceResponseSchema,
  CardReferenceList: cardReferenceListResponseSchema,
  MovedCards: moveBacklogCardsResponseSchema,
  Epic: epicSummaryResponseSchema,
  EpicList: epicListResponseSchema,
  Comment: commentResponseSchema,
  CommentList: commentListResponseSchema,
  CardEvent: cardTimelineEventSchema,
  CardEventList: cardTimelineResponseSchema,
  CardLink: cardLinkSchema,
  CardLinkList: cardLinkListResponseSchema,
  CardLinkChange: cardLinkChangeResponseSchema,
  Label: labelResponseSchema,
  LabelList: labelListResponseSchema,
  OpenApiDocument: z.looseObject({ openapi: z.string() }),
  Error: apiErrorSchema
}

export const requestSchemas = {
  CreateCard: createCardSchema,
  UpdateCard: updateCardSchema,
  MoveCard: moveCardSchema,
  MoveBacklogCards: moveBacklogCardsSchema,
  SetEpic: updateCardEpicSchema,
  CreateTask: createTaskSchema,
  MoveTask: moveTaskSchema,
  WriteComment: createCommentSchema,
  CreateLink: createLinkSchema,
  CreateEpic: createEpicSchema,
  CreateLabel: labelCreateInputSchema,
  UpdateLabel: labelUpdateInputSchema
}

export interface Operation {
  id: string
  tag: 'Cards' | 'Tasks' | 'Comments' | 'Links' | 'Labels' | 'Epics' | 'API'
  summary: string
  description?: string
  query?: z.ZodObject
  body?: keyof typeof requestSchemas
  /** Without one the operation answers 204. */
  response?: keyof typeof responseSchemas
  /** Set when a success is not 200. */
  status?: 201
  /** Error statuses besides those that follow from the method, query and body (see document.ts). */
  errors?: (400 | 422)[]
  /** Not about one project: no 403 or 404. `public` needs no credentials either. */
  access?: 'public' | 'account'
}

/** What the OpenAPI document says about each handler, keyed by its file under server/api like test/access-rules.ts. */
export const operations: Record<string, Operation> = {
  'v1/projects/[id]/cards/index.get.ts': { id: 'listBacklogCards', tag: 'Cards', summary: 'List the backlog', description: 'The issues of every open backlog section, in order.', query: cardListQuerySchema, response: 'CardList' },
  'v1/projects/[id]/cards/index.post.ts': { id: 'createCard', tag: 'Cards', summary: 'Create an issue', body: 'CreateCard', response: 'Card', status: 201, errors: [422] },
  'v1/projects/[id]/board/cards/index.get.ts': { id: 'listBoardCards', tag: 'Cards', summary: 'List the cards on the board', description: 'In a project with sprints, the cards of the active sprint.', query: boardCardsQuerySchema, response: 'CardList' },
  'v1/projects/[id]/cards/search.get.ts': { id: 'searchCards', tag: 'Cards', summary: 'Find cards by key or title', description: 'At most 8 cards: an exact key first, then the latest changed.', query: cardSearchQuerySchema, response: 'CardReferenceList' },
  'v1/projects/[id]/backlog/cards.patch.ts': { id: 'moveBacklogCards', tag: 'Cards', summary: 'Move several cards to another backlog section', description: 'All or none. Returns 409 when the backlog changed in the meantime.', body: 'MoveBacklogCards', response: 'MovedCards', errors: [422] },
  'v1/card-references.get.ts': { id: 'getCardReferences', tag: 'Cards', summary: 'Look up cards by key, across projects', query: cardReferencesQuerySchema, response: 'CardReferenceList', access: 'account' },
  'v1/cards/[key].get.ts': { id: 'getCard', tag: 'Cards', summary: 'Read a card', description: 'An issue, task or epic, with its tasks, labels, assignees and watchers.', response: 'CardDetail' },
  'v1/cards/[key].patch.ts': { id: 'updateCard', tag: 'Cards', summary: 'Change a card', description: 'Only the fields sent change. Returns 409 when an unfinished blocker keeps the status from changing.', body: 'UpdateCard', response: 'Card', errors: [422] },
  'v1/cards/[key].delete.ts': { id: 'deleteCard', tag: 'Cards', summary: 'Delete a card', description: 'Permanent. An issue takes its tasks along; an epic releases its issues. Archive a card to be able to restore it.' },
  'v1/cards/[key]/position.patch.ts': { id: 'moveCard', tag: 'Cards', summary: 'Move an issue', description: 'Puts the issue before another one, or last in the section when `beforeCardKey` is null, and can change its status.', body: 'MoveCard', response: 'Card', errors: [422] },
  'v1/cards/[key]/archive.post.ts': { id: 'archiveCard', tag: 'Cards', summary: 'Archive an issue with its tasks, or an epic', response: 'CardDetail', errors: [422] },
  'v1/cards/[key]/restore.post.ts': { id: 'restoreCard', tag: 'Cards', summary: 'Restore an archived issue or epic', response: 'CardDetail', errors: [422] },
  'v1/cards/[key]/epic.patch.ts': { id: 'setCardEpic', tag: 'Cards', summary: 'Put an issue in an epic, or take it out', body: 'SetEpic', response: 'CardDetail', errors: [422] },
  'v1/cards/[key]/events.get.ts': { id: 'listCardEvents', tag: 'Cards', summary: 'Read the history of a card', response: 'CardEventList' },
  'v1/cards/[key]/watch.put.ts': { id: 'watchCard', tag: 'Cards', summary: 'Watch a card', description: 'As the person or agent the credentials belong to.', response: 'CardDetail' },
  'v1/cards/[key]/watch.delete.ts': { id: 'unwatchCard', tag: 'Cards', summary: 'Stop watching a card', response: 'CardDetail' },

  'v1/cards/[key]/tasks/index.post.ts': { id: 'createTask', tag: 'Tasks', summary: 'Add a task to an issue', description: 'A task is a card with its own key: read, change and delete it like any card.', body: 'CreateTask', response: 'Card', status: 201 },
  'v1/cards/[key]/tasks/position.patch.ts': { id: 'moveTask', tag: 'Tasks', summary: 'Reorder a task within its issue', description: 'The key is that of the task. `beforeTaskKey` null puts it last.', body: 'MoveTask', response: 'Card', errors: [422] },

  'v1/cards/[key]/comments/index.get.ts': { id: 'listComments', tag: 'Comments', summary: 'List the comments on a card', description: 'A deleted comment stays in the list with a null body.', response: 'CommentList' },
  'v1/cards/[key]/comments/index.post.ts': { id: 'createComment', tag: 'Comments', summary: 'Comment on a card', body: 'WriteComment', response: 'Comment', status: 201 },
  'v1/cards/[key]/comments/[commentId].patch.ts': { id: 'updateComment', tag: 'Comments', summary: 'Edit a comment', description: 'Members change their own comments, Owners any.', body: 'WriteComment', response: 'Comment' },
  'v1/cards/[key]/comments/[commentId].delete.ts': { id: 'deleteComment', tag: 'Comments', summary: 'Delete a comment', description: 'Members delete their own comments, Owners any.', response: 'Comment' },
  'v1/cards/[key]/comments/[commentId]/reactions/[emoji].put.ts': { id: 'addReaction', tag: 'Comments', summary: 'React to a comment', response: 'Comment', errors: [400] },
  'v1/cards/[key]/comments/[commentId]/reactions/[emoji].delete.ts': { id: 'removeReaction', tag: 'Comments', summary: 'Remove a reaction from a comment', response: 'Comment', errors: [400] },

  'v1/cards/[key]/links/index.get.ts': { id: 'listCardLinks', tag: 'Links', summary: 'List the links of a card', response: 'CardLinkList' },
  'v1/cards/[key]/links/index.post.ts': { id: 'createCardLink', tag: 'Links', summary: 'Link a card to another', description: 'Returns 409 for a link that exists or would create a blocking cycle.', body: 'CreateLink', response: 'CardLinkChange', status: 201, errors: [422] },
  'v1/cards/[key]/links/[linkId].delete.ts': { id: 'deleteCardLink', tag: 'Links', summary: 'Remove a link, from either card', response: 'CardLinkChange' },

  'v1/cards/[key]/labels/[labelId].put.ts': { id: 'addCardLabel', tag: 'Labels', summary: 'Put a label on a card', response: 'CardDetail', errors: [422] },
  'v1/cards/[key]/labels/[labelId].delete.ts': { id: 'removeCardLabel', tag: 'Labels', summary: 'Take a label off a card', response: 'CardDetail' },
  'v1/projects/[id]/labels/index.get.ts': { id: 'listLabels', tag: 'Labels', summary: 'List the labels of a project', query: labelListQuerySchema, response: 'LabelList' },
  'v1/projects/[id]/labels/index.post.ts': { id: 'createLabel', tag: 'Labels', summary: 'Create a label', body: 'CreateLabel', response: 'Label', status: 201 },
  'v1/projects/[id]/labels/[labelId].patch.ts': { id: 'updateLabel', tag: 'Labels', summary: 'Rename, recolour, archive or restore a label', body: 'UpdateLabel', response: 'Label' },

  'v1/projects/[id]/epics/index.get.ts': { id: 'listEpics', tag: 'Epics', summary: 'List the epics of a project', query: epicListQuerySchema, response: 'EpicList' },
  'v1/projects/[id]/epics/index.post.ts': { id: 'createEpic', tag: 'Epics', summary: 'Create an epic', body: 'CreateEpic', response: 'Card', status: 201 },

  'v1/openapi.json.get.ts': { id: 'getOpenApiDocument', tag: 'API', summary: 'Read this document', response: 'OpenApiDocument', access: 'public' }
}
