import { z } from 'zod'

import {
  agentCreatedResponseSchema, agentCreateInputSchema, agentListResponseSchema, agentResponseSchema, agentRoleResponseSchema,
  agentTokenInputSchema, agentTokenResponseSchema, agentUpdateInputSchema
} from '#shared/contracts/agent'
import { administratorListResponseSchema, adminUserListResponseSchema, defaultThemesInputSchema, defaultThemesSchema } from '#shared/contracts/admin'
import { apiErrorSchema } from '#shared/contracts/api-error'
import { attachmentListResponseSchema, attachmentSchema, uploadAttachmentQuerySchema } from '#shared/contracts/attachment'
import {
  assignableListResponseSchema, boardCardsQuerySchema, cardDetailResponseSchema, cardLinkChangeResponseSchema, cardLinkListResponseSchema, cardLinkSchema,
  cardListQuerySchema, cardListResponseSchema, cardReferenceListResponseSchema, cardReferenceResponseSchema, cardReferencesQuerySchema,
  cardResponseSchema, cardSearchQuerySchema, cardSummaryResponseSchema, createCardSchema, createdCardResponseSchema, createEpicSchema, createLinkSchema,
  createTaskSchema, epicListQuerySchema, epicListResponseSchema, epicSummaryResponseSchema, mentionableListResponseSchema, moveBacklogCardsResponseSchema,
  moveBacklogCardsSchema, moveCardSchema, moveTaskSchema, tableCardsQuerySchema, tableCardsResponseSchema, updateCardEpicSchema, updateCardSchema
} from '#shared/contracts/card'
import { completeReminderSchema, createReminderSchema, myReminderListResponseSchema, reminderListResponseSchema, reminderResponseSchema, snoozeReminderSchema, updateReminderSchema } from '#shared/contracts/card-reminder'
import { cardTimelineEventSchema, cardTimelineResponseSchema } from '#shared/contracts/card-timeline'
import { commentListResponseSchema, commentResponseSchema, createCommentSchema } from '#shared/contracts/comment'
import {
  customFieldCreateInputSchema, customFieldListQuerySchema, customFieldListResponseSchema, customFieldOrderInputSchema,
  customFieldResponseSchema, customFieldUpdateInputSchema
} from '#shared/contracts/custom-field'
import { cardTypeCreateInputSchema, cardTypeListQuerySchema, cardTypeListResponseSchema, cardTypeOrderInputSchema, cardTypeResponseSchema, cardTypeUpdateInputSchema } from '#shared/contracts/card-type'
import { inviteCreateInputSchema, inviteJoinResponseSchema, inviteListResponseSchema, invitePreviewSchema, inviteResponseSchema } from '#shared/contracts/invite'
import { labelCreateInputSchema, labelListQuerySchema, labelListResponseSchema, labelResponseSchema, labelUpdateInputSchema } from '#shared/contracts/label'
import {
  memberAddInputSchema, memberListResponseSchema, memberResponseSchema, memberRoleResponseSchema, memberUpdateInputSchema,
  personListResponseSchema, personSearchQuerySchema
} from '#shared/contracts/member'
import { notificationListSchema, notificationQuerySchema, notificationSchema } from '#shared/contracts/notification'
import { pastSprintsResponseSchema } from '#shared/contracts/past-sprints'
import {
  boardSectionInputSchema, createProjectSchema, projectDetailResponseSchema, projectEstimatesResponseSchema, projectListQuerySchema,
  projectListResponseSchema, projectModeInputSchema, projectResponseSchema, projectSummaryResponseSchema, updateProjectSchema
} from '#shared/contracts/project'
import { projectOverviewQuerySchema, projectOverviewResponseSchema } from '#shared/contracts/project-overview'
import { projectTimelineEventSchema, projectTimelineQuerySchema, projectTimelineResponseSchema } from '#shared/contracts/project-timeline'
import { cardPullRequestChangeResponseSchema, cardPullRequestListResponseSchema, linkPullRequestSchema } from '#shared/contracts/pull-request'
import { pullRequestRulesInputSchema, pullRequestRulesSchema } from '#shared/contracts/pull-request-rules'
import { repositoryListResponseSchema } from '#shared/contracts/repository'
import {
  closeSectionInputSchema, moveSectionInputSchema, sectionCreateInputSchema, sectionDeleteResponseSchema, sectionListResponseSchema,
  sectionNameInputSchema, sectionResponseSchema, sectionTypeInputSchema, startSprintInputSchema
} from '#shared/contracts/section'
import {
  projectStatusListResponseSchema, projectStatusResponseSchema, statusCreateInputSchema, statusDeleteQuerySchema, statusOrderInputSchema,
  statusUpdateInputSchema
} from '#shared/contracts/status'
import { issueTokenSchema, tokenCreatedResponseSchema, tokenListResponseSchema } from '#shared/contracts/token'

/** The contracts under components/schemas, by name. A response and a request never share a name. */
export const responseSchemas = {
  AdminUserList: adminUserListResponseSchema,
  AdministratorList: administratorListResponseSchema,
  DefaultThemes: defaultThemesSchema,
  Card: cardResponseSchema,
  CreatedCard: createdCardResponseSchema,
  CardDetail: cardDetailResponseSchema,
  CardSummary: cardSummaryResponseSchema,
  CardList: cardListResponseSchema,
  TableCards: tableCardsResponseSchema,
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
  Attachment: attachmentSchema,
  AttachmentList: attachmentListResponseSchema,
  Reminder: reminderResponseSchema,
  ReminderList: reminderListResponseSchema,
  MyReminderList: myReminderListResponseSchema,
  CardLinkChange: cardLinkChangeResponseSchema,
  CardPullRequestList: cardPullRequestListResponseSchema,
  CardPullRequestChange: cardPullRequestChangeResponseSchema,
  CardTypeDefinition: cardTypeResponseSchema,
  CardTypeList: cardTypeListResponseSchema,
  Label: labelResponseSchema,
  LabelList: labelListResponseSchema,
  Project: projectResponseSchema,
  ProjectDetail: projectDetailResponseSchema,
  ProjectSummary: projectSummaryResponseSchema,
  ProjectList: projectListResponseSchema,
  ProjectOverview: projectOverviewResponseSchema,
  ProjectEstimates: projectEstimatesResponseSchema,
  ProjectEvent: projectTimelineEventSchema,
  ProjectEventPage: projectTimelineResponseSchema,
  PastSprints: pastSprintsResponseSchema,
  AssignableList: assignableListResponseSchema,
  MentionableList: mentionableListResponseSchema,
  Section: sectionResponseSchema,
  SectionList: sectionListResponseSchema,
  DeletedSection: sectionDeleteResponseSchema,
  Status: projectStatusResponseSchema,
  StatusList: projectStatusListResponseSchema,
  RepositoryList: repositoryListResponseSchema,
  PullRequestRules: pullRequestRulesSchema,
  CustomField: customFieldResponseSchema,
  CustomFieldList: customFieldListResponseSchema,
  Member: memberResponseSchema,
  MemberList: memberListResponseSchema,
  MemberRole: memberRoleResponseSchema,
  PersonList: personListResponseSchema,
  Invite: inviteResponseSchema,
  InviteList: inviteListResponseSchema,
  InvitePreview: invitePreviewSchema,
  JoinedProject: inviteJoinResponseSchema,
  Agent: agentResponseSchema,
  AgentList: agentListResponseSchema,
  AgentRole: agentRoleResponseSchema,
  AgentToken: agentTokenResponseSchema,
  CreatedAgent: agentCreatedResponseSchema,
  Notification: notificationSchema,
  NotificationList: notificationListSchema,
  TokenList: tokenListResponseSchema,
  CreatedToken: tokenCreatedResponseSchema,
  LiveEvents: z.string(),
  Health: z.object({ status: z.enum(['ok', 'unavailable']) }),
  OpenApiDocument: z.looseObject({ openapi: z.string() }),
  Error: apiErrorSchema
}

export const requestSchemas = {
  SetDefaultThemes: defaultThemesInputSchema,
  CreateCard: createCardSchema,
  UpdateCard: updateCardSchema,
  MoveCard: moveCardSchema,
  MoveBacklogCards: moveBacklogCardsSchema,
  SetEpic: updateCardEpicSchema,
  CreateTask: createTaskSchema,
  MoveTask: moveTaskSchema,
  WriteComment: createCommentSchema,
  CreateLink: createLinkSchema,
  CreateReminder: createReminderSchema,
  UpdateReminder: updateReminderSchema,
  SnoozeReminder: snoozeReminderSchema,
  CompleteReminder: completeReminderSchema,
  LinkPullRequest: linkPullRequestSchema,
  CreateEpic: createEpicSchema,
  CreateCardType: cardTypeCreateInputSchema,
  UpdateCardType: cardTypeUpdateInputSchema,
  OrderCardTypes: cardTypeOrderInputSchema,
  CreateLabel: labelCreateInputSchema,
  UpdateLabel: labelUpdateInputSchema,
  CreateProject: createProjectSchema,
  UpdateProject: updateProjectSchema,
  SetBoardSection: boardSectionInputSchema,
  SetProjectMode: projectModeInputSchema,
  CreateSection: sectionCreateInputSchema,
  RenameSection: sectionNameInputSchema,
  MoveSection: moveSectionInputSchema,
  SetSectionType: sectionTypeInputSchema,
  StartSprint: startSprintInputSchema,
  CompleteSprint: closeSectionInputSchema,
  CreateStatus: statusCreateInputSchema,
  UpdatePullRequestRules: pullRequestRulesInputSchema,
  UpdateStatus: statusUpdateInputSchema,
  OrderStatuses: statusOrderInputSchema,
  CreateCustomField: customFieldCreateInputSchema,
  UpdateCustomField: customFieldUpdateInputSchema,
  OrderCustomFields: customFieldOrderInputSchema,
  AddMember: memberAddInputSchema,
  UpdateMember: memberUpdateInputSchema,
  CreateInvite: inviteCreateInputSchema,
  CreateAgent: agentCreateInputSchema,
  UpdateAgent: agentUpdateInputSchema,
  RegenerateAgentToken: agentTokenInputSchema,
  CreateToken: issueTokenSchema
}

export interface Operation {
  id: string
  tag: 'Projects' | 'Cards' | 'Tasks' | 'Comments' | 'Attachments' | 'Links' | 'Reminders' | 'Labels' | 'Card types' | 'Epics' | 'Sections' | 'Statuses' | 'Custom fields' | 'Repositories' | 'Members' | 'Invites' | 'Agents' | 'Notifications' | 'Tokens' | 'Administration' | 'API'
  summary: string
  description?: string
  query?: z.ZodObject
  /** The body is a file, not JSON. */
  upload?: true
  /** The success answers with a file, not JSON. */
  download?: true
  body?: keyof typeof requestSchemas
  /** Without one the operation answers 204. */
  response?: keyof typeof responseSchemas
  /** Set when a success is not 200. */
  status?: 201
  /** Error statuses besides those that follow from the method, query and body (see document.ts). */
  errors?: (400 | 403 | 404 | 409 | 413 | 422 | 429)[]
  /** Not about one project, so no 403 or 404 by itself. `public` needs no credentials either. */
  access?: 'public' | 'account'
  /** Only for a signed-in browser: an API token gets a 403. */
  session?: true
  /** Accepts an Idempotency-Key header (see create-once.ts). */
  retryable?: true
  /** Of the response, when it is not JSON. */
  contentType?: 'text/event-stream'
  /** The body of a 5xx, when it is not an Error. */
  failure?: keyof typeof responseSchemas
}

/** What the OpenAPI document says about each handler, keyed by its file under server/api like test/access-rules.ts. */
export const operations: Record<string, Operation> = {
  'v1/projects/index.get.ts': { id: 'listProjects', tag: 'Projects', summary: 'List your projects', description: 'With a token, only the projects it may read.', query: projectListQuerySchema, response: 'ProjectList', access: 'account' },
  'v1/projects/index.post.ts': { id: 'createProject', tag: 'Projects', summary: 'Create a project', description: 'You become its Owner. A token needs the permission to create projects, and gets read and write access to the new project. Returns 409 for a prefix that is taken.', body: 'CreateProject', response: 'Project', status: 201, retryable: true, errors: [403, 404, 409], access: 'account' },
  'v1/projects/[id].get.ts': { id: 'getProject', tag: 'Projects', summary: 'Read a project', response: 'ProjectDetail' },
  'v1/projects/[id].patch.ts': { id: 'updateProject', tag: 'Projects', summary: 'Rename a project', description: 'The prefix never changes: it is part of every card key.', body: 'UpdateProject', response: 'ProjectDetail' },
  'v1/projects/[id]/archive.post.ts': { id: 'archiveProject', tag: 'Projects', summary: 'Archive a project', description: 'An archived project is read-only. Returns 409 while a sprint is running.', response: 'ProjectDetail' },
  'v1/projects/[id]/restore.post.ts': { id: 'restoreProject', tag: 'Projects', summary: 'Restore an archived project', response: 'ProjectDetail' },
  'v1/projects/[id]/board.patch.ts': { id: 'setBoardSection', tag: 'Projects', summary: 'Choose the section that feeds the board', description: 'Only for a kanban project: with sprints the active sprint feeds the board.', body: 'SetBoardSection', response: 'SectionList', errors: [422] },
  'v1/projects/[id]/mode.patch.ts': { id: 'setProjectMode', tag: 'Projects', summary: 'Switch between kanban and sprints', description: 'A project with an active sprint cannot go back to kanban.', body: 'SetProjectMode', response: 'SectionList', errors: [422] },
  'v1/projects/[id]/overview.get.ts': { id: 'getProjectOverview', tag: 'Projects', summary: 'Read the throughput and recent work of a project', query: projectOverviewQuerySchema, response: 'ProjectOverview' },
  'v1/projects/[id]/estimates.get.ts': { id: 'getProjectEstimates', tag: 'Projects', summary: 'Add up the estimates per backlog section', description: 'By section key, with the name of the section, archived issues left out.', response: 'ProjectEstimates' },
  'v1/projects/[id]/past-sprints.get.ts': { id: 'listPastSprints', tag: 'Projects', summary: 'List the completed sprints with their cards', response: 'PastSprints' },
  'v1/projects/[id]/timeline.get.ts': { id: 'listProjectEvents', tag: 'Projects', summary: 'Read the history of a project', description: 'Newest first, in pages.', query: projectTimelineQuerySchema, response: 'ProjectEventPage' },
  'v1/projects/[id]/assignees.get.ts': { id: 'listAssignees', tag: 'Projects', summary: 'List who can be assigned to cards', response: 'AssignableList' },
  'v1/projects/[id]/mentionable.get.ts': { id: 'listMentionable', tag: 'Projects', summary: 'List who can be mentioned', response: 'MentionableList' },

  'v1/projects/[id]/cards/index.get.ts': { id: 'listBacklogCards', tag: 'Cards', summary: 'List the backlog', description: 'The issues of every open backlog section, in order.', query: cardListQuerySchema, response: 'CardList' },
  'v1/projects/[id]/cards/index.post.ts': { id: 'createCard', tag: 'Cards', summary: 'Create an issue', description: 'Returns 422, and creates nothing, for a status the project does not have or a label that is archived or of another project.', body: 'CreateCard', response: 'CreatedCard', status: 201, retryable: true, errors: [422] },
  'v1/projects/[id]/board/cards/index.get.ts': { id: 'listBoardCards', tag: 'Cards', summary: 'List the cards on the board', description: 'In a project with sprints, the cards of the active sprint.', query: boardCardsQuerySchema, response: 'CardList' },
  'v1/projects/[id]/cards/table.get.ts': { id: 'listTableCards', tag: 'Cards', summary: 'List issues for a table', description: 'Every issue that is not archived, done ones too, sorted by one column and a page at a time.', query: tableCardsQuerySchema, response: 'TableCards' },
  'v1/projects/[id]/cards/search.get.ts': { id: 'searchCards', tag: 'Cards', summary: 'Find cards by key or title', description: 'At most 8 cards: an exact key first, then the latest changed.', query: cardSearchQuerySchema, response: 'CardReferenceList' },
  'v1/projects/[id]/backlog/cards.patch.ts': { id: 'moveBacklogCards', tag: 'Cards', summary: 'Move several cards to another backlog section', description: 'All or none. Takes any open issues of `fromSection` (or of a section further from `toSection`), in any order; they keep their backlog order. Returns 409 when a card is done or no longer there.', body: 'MoveBacklogCards', response: 'MovedCards', errors: [422] },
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

  'v1/cards/[key]/tasks/index.post.ts': { id: 'createTask', tag: 'Tasks', summary: 'Add a task to an issue', description: 'A task is a card with its own key: read, change and delete it like any card.', body: 'CreateTask', response: 'Card', status: 201, retryable: true },
  'v1/cards/[key]/tasks/position.patch.ts': { id: 'moveTask', tag: 'Tasks', summary: 'Reorder a task within its issue', description: 'The key is that of the task. `beforeTaskKey` null puts it last.', body: 'MoveTask', response: 'Card', errors: [422] },

  'v1/cards/[key]/comments/index.get.ts': { id: 'listComments', tag: 'Comments', summary: 'List the comments on a card', description: 'A deleted comment stays in the list with a null body.', response: 'CommentList' },
  'v1/cards/[key]/comments/index.post.ts': { id: 'createComment', tag: 'Comments', summary: 'Comment on a card', body: 'WriteComment', response: 'Comment', status: 201, retryable: true },
  'v1/cards/[key]/comments/[commentId].patch.ts': { id: 'updateComment', tag: 'Comments', summary: 'Edit a comment', description: 'Only its author can. Earlier versions are kept.', body: 'WriteComment', response: 'Comment' },
  'v1/cards/[key]/comments/[commentId].delete.ts': { id: 'deleteComment', tag: 'Comments', summary: 'Delete a comment', description: 'Members delete their own comments, Owners any.', response: 'Comment' },
  'v1/cards/[key]/comments/[commentId]/reactions/[emoji].put.ts': { id: 'addReaction', tag: 'Comments', summary: 'React to a comment', response: 'Comment', errors: [400] },
  'v1/cards/[key]/comments/[commentId]/reactions/[emoji].delete.ts': { id: 'removeReaction', tag: 'Comments', summary: 'Remove a reaction from a comment', response: 'Comment', errors: [400] },

  'v1/cards/[key]/links/index.get.ts': { id: 'listCardLinks', tag: 'Links', summary: 'List the links of a card', response: 'CardLinkList' },
  'v1/cards/[key]/links/index.post.ts': { id: 'createCardLink', tag: 'Links', summary: 'Link a card to another', description: 'Returns 409 for a link that exists or would create a blocking cycle.', body: 'CreateLink', response: 'CardLinkChange', status: 201, errors: [422] },
  'v1/cards/[key]/links/[linkId].delete.ts': { id: 'deleteCardLink', tag: 'Links', summary: 'Remove a link, from either card', response: 'CardLinkChange' },
  'v1/cards/[key]/pull-requests/index.get.ts': { id: 'listCardPullRequests', tag: 'Links', summary: 'List the pull requests of a card', response: 'CardPullRequestList' },
  'v1/cards/[key]/pull-requests/index.post.ts': { id: 'linkPullRequest', tag: 'Links', summary: 'Link a pull request to a card', description: 'For a pull request that does not name the card. Its repository must be connected to the project. Returns 409 when it is already linked.', body: 'LinkPullRequest', response: 'CardPullRequestChange', status: 201, errors: [422] },
  'v1/cards/[key]/pull-requests/[pullRequestId].delete.ts': { id: 'unlinkPullRequest', tag: 'Links', summary: 'Remove a pull request from a card', description: 'It stays away, also when it names the card, until someone links it again.', response: 'CardPullRequestChange' },
  'v1/cards/[key]/attachments/index.get.ts': { id: 'listAttachments', tag: 'Attachments', summary: 'List the files of a card', description: 'Newest first.', response: 'AttachmentList' },
  'v1/cards/[key]/attachments/index.post.ts': { id: 'uploadAttachment', tag: 'Attachments', summary: 'Attach a file to a card', description: 'The body is the file itself, at most 10 MB.', query: uploadAttachmentQuerySchema, upload: true, response: 'Attachment', status: 201, errors: [413] },
  'v1/cards/[key]/attachments/[attachmentId].get.ts': { id: 'downloadAttachment', tag: 'Attachments', summary: 'Download a file of a card', download: true },
  'v1/cards/[key]/attachments/[attachmentId].delete.ts': { id: 'deleteAttachment', tag: 'Attachments', summary: 'Delete a file from a card', description: 'For good, for everyone.' },

  'v1/reminders/index.get.ts': { id: 'listMyReminders', tag: 'Reminders', summary: 'List your reminders, across projects', description: 'Those of cards you are assigned to, and of cards you created that have no assignee: overdue and upcoming, soonest first. A recurring reminder shows its next occurrence. A token sees those of the projects it may read.', response: 'MyReminderList', access: 'account' },
  'v1/cards/[key]/reminders/index.get.ts': { id: 'listReminders', tag: 'Reminders', summary: 'List the reminders of a card', description: 'Soonest first, then those without a time. A completed one-off reminder is only in the history of the card.', response: 'ReminderList' },
  'v1/cards/[key]/reminders/index.post.ts': { id: 'createReminder', tag: 'Reminders', summary: 'Add a reminder to a card', description: 'At a fixed time (`at`), or some days before or after the due date or a date field (`relative`). It goes to the assignees of the card, or to you when it has none.', body: 'CreateReminder', response: 'Reminder', status: 201, retryable: true, errors: [422] },
  'v1/cards/[key]/reminders/[reminderId].patch.ts': { id: 'updateReminder', tag: 'Reminders', summary: 'Change a reminder', description: 'Only the fields sent change. `timeZone` counts only together with a new time, date rule or recurrence. Sending `at` or `relative` switches between a fixed and a date-following reminder.', body: 'UpdateReminder', response: 'Reminder', errors: [422] },
  'v1/cards/[key]/reminders/[reminderId].delete.ts': { id: 'deleteReminder', tag: 'Reminders', summary: 'Delete a reminder' },
  'v1/cards/[key]/reminders/[reminderId]/complete.post.ts': { id: 'completeReminder', tag: 'Reminders', summary: 'Complete a reminder, for everyone', description: 'A recurring reminder moves to its next scheduled time after now; missed ones are skipped.', body: 'CompleteReminder', response: 'Reminder' },
  'v1/cards/[key]/reminders/[reminderId]/snooze.post.ts': { id: 'snoozeReminder', tag: 'Reminders', summary: 'Snooze a reminder, for everyone', body: 'SnoozeReminder', response: 'Reminder', errors: [422] },

  'v1/cards/[key]/labels/[labelId].put.ts': { id: 'addCardLabel', tag: 'Labels', summary: 'Put a label on a card', response: 'CardDetail', errors: [422] },
  'v1/cards/[key]/labels/[labelId].delete.ts': { id: 'removeCardLabel', tag: 'Labels', summary: 'Take a label off a card', response: 'CardDetail' },
  'v1/projects/[id]/labels/index.get.ts': { id: 'listLabels', tag: 'Labels', summary: 'List the labels of a project', query: labelListQuerySchema, response: 'LabelList' },
  'v1/projects/[id]/labels/index.post.ts': { id: 'createLabel', tag: 'Labels', summary: 'Create a label', body: 'CreateLabel', response: 'Label', status: 201, retryable: true },
  'v1/projects/[id]/labels/[labelId].patch.ts': { id: 'updateLabel', tag: 'Labels', summary: 'Rename, recolour, archive or restore a label', body: 'UpdateLabel', response: 'Label' },

  'v1/projects/[id]/card-types/index.get.ts': { id: 'listCardTypes', tag: 'Card types', summary: 'List the card types of a project, in menu order', query: cardTypeListQuerySchema, response: 'CardTypeList' },
  'v1/projects/[id]/card-types/index.post.ts': { id: 'createCardType', tag: 'Card types', summary: 'Create a card type', body: 'CreateCardType', response: 'CardTypeDefinition', status: 201, retryable: true },
  'v1/projects/[id]/card-types/[typeId].patch.ts': { id: 'updateCardType', tag: 'Card types', summary: 'Edit, archive or restore a card type', description: 'An archived type keeps its cards but takes no new ones. `parentTypeIds` (null for all) and `parentRequired` set which parents its cards may have; they apply when a card is created or its parent changes. Returns 422 for the last active type of a level and for parent rules that cannot hold.', body: 'UpdateCardType', response: 'CardTypeDefinition', errors: [422] },
  'v1/projects/[id]/card-types/[typeId].delete.ts': { id: 'deleteCardType', tag: 'Card types', summary: 'Delete a card type no card has', description: 'Returns 422 while cards have the type, archived ones included, and for the last active type of a level.', errors: [422] },
  'v1/projects/[id]/card-types/order.put.ts': { id: 'orderCardTypes', tag: 'Card types', summary: 'Reorder the card types', description: 'List every card type, archived ones too.', body: 'OrderCardTypes', response: 'CardTypeList', errors: [422] },

  'v1/projects/[id]/epics/index.get.ts': { id: 'listEpics', tag: 'Epics', summary: 'List the epics of a project', query: epicListQuerySchema, response: 'EpicList' },
  'v1/projects/[id]/epics/index.post.ts': { id: 'createEpic', tag: 'Epics', summary: 'Create an epic', body: 'CreateEpic', response: 'Card', status: 201, retryable: true },

  'v1/projects/[id]/sections.get.ts': { id: 'listSections', tag: 'Sections', summary: 'List the backlog sections and sprints', response: 'SectionList' },
  'v1/projects/[id]/sections.post.ts': { id: 'createSection', tag: 'Sections', summary: 'Add a section or a planned sprint', body: 'CreateSection', response: 'Section', status: 201, retryable: true, errors: [422] },
  'v1/projects/[id]/sections/[key].patch.ts': { id: 'renameSection', tag: 'Sections', summary: 'Rename a section', body: 'RenameSection', response: 'Section' },
  'v1/projects/[id]/sections/[key].delete.ts': { id: 'deleteSection', tag: 'Sections', summary: 'Delete a section', description: 'Its cards move to another section. Inbox and the section that feeds the board cannot be deleted.', query: closeSectionInputSchema, response: 'DeletedSection', errors: [422] },
  'v1/projects/[id]/sections/[key]/position.patch.ts': { id: 'moveSection', tag: 'Sections', summary: 'Reorder a section', description: 'Puts the section above another one, or last when `beforeKey` is null.', body: 'MoveSection', response: 'SectionList', errors: [422] },
  'v1/projects/[id]/sections/[key]/type.patch.ts': { id: 'setSectionType', tag: 'Sections', summary: 'Make a section a list or a planned sprint', body: 'SetSectionType', response: 'Section', errors: [422] },
  'v1/projects/[id]/sections/[key]/start.post.ts': { id: 'startSprint', tag: 'Sections', summary: 'Start a planned sprint', description: 'One sprint runs at a time.', body: 'StartSprint', response: 'SectionList', errors: [422] },
  'v1/projects/[id]/sections/[key]/complete.post.ts': { id: 'completeSprint', tag: 'Sections', summary: 'Complete the active sprint', description: 'Its unfinished cards move to another section.', body: 'CompleteSprint', response: 'SectionList', errors: [422] },

  'v1/projects/[id]/statuses.get.ts': { id: 'listStatuses', tag: 'Statuses', summary: 'List the statuses of a project, in board order', response: 'StatusList' },
  'v1/projects/[id]/statuses.post.ts': { id: 'createStatus', tag: 'Statuses', summary: 'Add a status, last on the board', description: 'Returns 409 for a name that is taken.', body: 'CreateStatus', response: 'Status', status: 201, retryable: true },
  'v1/projects/[id]/statuses/[statusId].patch.ts': { id: 'updateStatus', tag: 'Statuses', summary: 'Rename a status or change its category', description: 'Returns 409 for a name that is taken.', body: 'UpdateStatus', response: 'Status', errors: [422] },
  'v1/projects/[id]/statuses/[statusId].delete.ts': { id: 'deleteStatus', tag: 'Statuses', summary: 'Delete a status', description: 'Returns the statuses that are left. A project keeps at least one to do and one done status.', query: statusDeleteQuerySchema, response: 'StatusList', errors: [422] },
  'v1/projects/[id]/statuses/order.put.ts': { id: 'orderStatuses', tag: 'Statuses', summary: 'Reorder the statuses', description: '`ids` lists every status of the project once.', body: 'OrderStatuses', response: 'StatusList', errors: [422] },

  'v1/projects/[id]/custom-fields/index.get.ts': { id: 'listCustomFields', tag: 'Custom fields', summary: 'List the custom fields of a project', query: customFieldListQuerySchema, response: 'CustomFieldList' },
  'v1/projects/[id]/custom-fields/index.post.ts': { id: 'createCustomField', tag: 'Custom fields', summary: 'Add a custom field', description: 'The type never changes afterwards. Returns 409 for a name that is taken.', body: 'CreateCustomField', response: 'CustomField', status: 201, retryable: true },
  'v1/projects/[id]/custom-fields/[fieldId].patch.ts': { id: 'updateCustomField', tag: 'Custom fields', summary: 'Change, archive or restore a custom field', description: '`options` replaces the whole list: an option left out is deleted. Returns 409 for a name that is taken.', body: 'UpdateCustomField', response: 'CustomField' },
  'v1/projects/[id]/custom-fields/order.put.ts': { id: 'orderCustomFields', tag: 'Custom fields', summary: 'Reorder the custom fields', description: '`ids` lists every active field of the project once.', body: 'OrderCustomFields', response: 'CustomFieldList', errors: [422] },

  'v1/projects/[id]/pull-request-rules.get.ts': { id: 'getPullRequestRules', tag: 'Repositories', summary: 'Get the statuses that pull requests move cards to', response: 'PullRequestRules' },
  'v1/projects/[id]/pull-request-rules.patch.ts': { id: 'updatePullRequestRules', tag: 'Repositories', summary: 'Change the statuses that pull requests move cards to', description: 'For Owners. A field that is left out stays; null moves nothing. `openedFrom` and `mergedFrom` replace the list; empty means any status. `mergedInto` and `mergedBranches` say which base branches a merge counts in, and need a `merged` status. Deleting a status resets a setting that moves to it to null, and in the lists the replacement status takes its place.', body: 'UpdatePullRequestRules', response: 'PullRequestRules', errors: [422] },
  'v1/projects/[id]/repositories/index.get.ts': { id: 'listRepositories', tag: 'Repositories', summary: 'List the connected repositories of a project', description: 'Connecting one happens in the project settings, because the service it lives at has to sign the person in.', response: 'RepositoryList' },
  'v1/projects/[id]/repositories/[repositoryId].delete.ts': { id: 'disconnectRepository', tag: 'Repositories', summary: 'Disconnect a repository', description: 'For Owners. Links from cards to the repository stay, marked disconnected.' },

  'v1/projects/[id]/members/index.get.ts': { id: 'listMembers', tag: 'Members', summary: 'List the members of a project', description: 'Email addresses are null unless you are an Owner.', response: 'MemberList' },
  'v1/projects/[id]/members/index.post.ts': { id: 'addMember', tag: 'Members', summary: 'Add someone who has an account', description: 'Returns 409 for someone who is a member already.', body: 'AddMember', response: 'MemberRole', status: 201, session: true },
  'v1/projects/[id]/members/[userId].patch.ts': { id: 'updateMember', tag: 'Members', summary: 'Change the role of a member', description: 'Returns 409 for the last Owner.', body: 'UpdateMember', response: 'MemberRole', session: true },
  'v1/projects/[id]/members/[userId].delete.ts': { id: 'removeMember', tag: 'Members', summary: 'Remove a member, or leave the project', description: 'Owners remove anyone, everyone can remove themselves. Returns 409 for the last Owner.', session: true },
  'v1/projects/[id]/people.get.ts': { id: 'searchPeople', tag: 'Members', summary: 'Find people to add', description: 'People who share another project with you, or the one person with exactly that email address.', query: personSearchQuerySchema, response: 'PersonList', errors: [429], session: true },

  'v1/projects/[id]/invites/index.get.ts': { id: 'listInvites', tag: 'Invites', summary: 'List the invite links of a project', description: 'The working links, and those that stopped in the last 30 days.', response: 'InviteList', session: true },
  'v1/projects/[id]/invites/index.post.ts': { id: 'createInvite', tag: 'Invites', summary: 'Create an invite link', body: 'CreateInvite', response: 'Invite', status: 201, session: true },
  'v1/projects/[id]/invites/[inviteId].delete.ts': { id: 'revokeInvite', tag: 'Invites', summary: 'Revoke an invite link', session: true },
  'v1/invites/[secret]/index.get.ts': { id: 'previewInvite', tag: 'Invites', summary: 'See what an invite link is for', description: 'Only a working link names the project. It also sets a cookie that lets a new person register while registration is closed.', response: 'InvitePreview', errors: [404], access: 'public' },
  'v1/invites/[secret]/join.post.ts': { id: 'joinProject', tag: 'Invites', summary: 'Join a project through an invite link', description: 'Returns 404 for a link that does not work. `joined` is false for someone who was a member already.', response: 'JoinedProject', errors: [404], access: 'account', session: true },

  'v1/projects/[id]/agents/index.get.ts': { id: 'listAgents', tag: 'Agents', summary: 'List the agents of a project', response: 'AgentList', session: true },
  'v1/projects/[id]/agents/index.post.ts': { id: 'createAgent', tag: 'Agents', summary: 'Add an agent', description: 'The answer holds the secret of its token, which is not shown again.', body: 'CreateAgent', response: 'CreatedAgent', status: 201, session: true },
  'v1/projects/[id]/agents/[agentId].patch.ts': { id: 'updateAgent', tag: 'Agents', summary: 'Change the role of an agent', body: 'UpdateAgent', response: 'AgentRole', session: true },
  'v1/projects/[id]/agents/[agentId].delete.ts': { id: 'removeAgent', tag: 'Agents', summary: 'Remove an agent and revoke its token', session: true },
  'v1/projects/[id]/agents/[agentId]/token.post.ts': { id: 'regenerateAgentToken', tag: 'Agents', summary: 'Give an agent a new token', description: 'The old token stops working at once. The new secret is not shown again.', body: 'RegenerateAgentToken', response: 'AgentToken', session: true },

  'v1/notifications/index.get.ts': { id: 'listNotifications', tag: 'Notifications', summary: 'List your notifications', description: 'Newest first, in pages. A token sees those of the projects it may read; agents get no notifications.', query: notificationQuerySchema, response: 'NotificationList', access: 'account' },
  'v1/notifications/read.post.ts': { id: 'readAllNotifications', tag: 'Notifications', summary: 'Mark all notifications as read', description: 'A token marks those of the projects it may write, and needs at least one.', errors: [403], access: 'account' },
  'v1/notifications/[id]/read.put.ts': { id: 'readNotification', tag: 'Notifications', summary: 'Mark a notification as read', errors: [403, 404], access: 'account' },
  'v1/notifications/[id]/read.delete.ts': { id: 'unreadNotification', tag: 'Notifications', summary: 'Mark a notification as unread', errors: [403, 404], access: 'account' },

  'v1/admin/administrators.get.ts': { id: 'listAdministrators', tag: 'Administration', summary: 'List the names of the administrators', response: 'AdministratorList', access: 'account', session: true },
  'v1/admin/default-themes.patch.ts': { id: 'setDefaultThemes', tag: 'Administration', summary: 'Set the default themes', description: 'Administrators only. For everyone who has not picked a theme, and the sign-in pages.', body: 'SetDefaultThemes', response: 'DefaultThemes', errors: [403], access: 'account', session: true },
  'v1/admin/users/index.get.ts': { id: 'listUsers', tag: 'Administration', summary: 'List everyone with an account', description: 'Administrators only. Agents are not listed.', response: 'AdminUserList', errors: [403], access: 'account', session: true },
  'v1/admin/users/[id]/admin.put.ts': { id: 'makeAdministrator', tag: 'Administration', summary: 'Make someone an administrator', description: 'Administrators only.', errors: [403, 404], access: 'account', session: true },
  'v1/admin/users/[id]/admin.delete.ts': { id: 'removeAdministrator', tag: 'Administration', summary: 'Remove someone as administrator', description: 'Administrators only. The last administrator cannot lose the role.', errors: [403, 404, 409], access: 'account', session: true },

  'v1/tokens/index.get.ts': { id: 'listTokens', tag: 'Tokens', summary: 'List your personal access tokens', description: 'Expired and revoked ones included, without their secrets.', response: 'TokenList', access: 'account', session: true },
  'v1/tokens/index.post.ts': { id: 'createToken', tag: 'Tokens', summary: 'Create a personal access token', description: 'The secret is not shown again. Returns 404 when you are not a member of one of the projects.', body: 'CreateToken', response: 'CreatedToken', status: 201, errors: [404], access: 'account', session: true },
  'v1/tokens/[id].delete.ts': { id: 'revokeToken', tag: 'Tokens', summary: 'Revoke a personal access token', errors: [404], access: 'account', session: true },

  'v1/openapi.json.get.ts': { id: 'getOpenApiDocument', tag: 'API', summary: 'Read this document', response: 'OpenApiDocument', access: 'public' },
  'v1/live.get.ts': { id: 'streamLiveUpdates', tag: 'API', summary: 'Listen for changes', description: 'Server-sent events that say something changed, not what: `project` has a project id as its data, `user` is about your own account and has none. `ready` opens the stream; a second one means you may have missed changes. The stream ends after an hour, and an `EventSource` reconnects by itself.', response: 'LiveEvents', access: 'account', session: true, contentType: 'text/event-stream' },
  'health.get.ts': { id: 'getHealth', tag: 'API', summary: 'Check that the app and its database work', description: 'For container health checks and probes. Answers 503 with the status `unavailable` when the database cannot be reached.', response: 'Health', access: 'public', failure: 'Health' }
}
