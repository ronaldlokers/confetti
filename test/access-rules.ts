import type { ProjectMemberRole } from '#shared/constants/project'

/** What a rule's request builder can use. Everything is made through the API as the project's Owner. */
export interface AccessFixture {
  projectId: string
  /** A new card, epic, task, section and so on: the key or id of what a route acts on. */
  card: () => Promise<string>
  epic: () => Promise<string>
  task: () => Promise<string>
  comment: () => Promise<{ key: string, id: string }>
  label: () => Promise<string>
  field: () => Promise<string>
  status: () => Promise<string>
  cardType: () => Promise<string>
  section: () => Promise<string>
  repository: () => Promise<string>
  invite: () => Promise<string>
  agent: () => Promise<string>
  link: () => Promise<{ key: string, id: string }>
  reminder: () => Promise<{ key: string, id: string }>
  pullRequest: () => Promise<{ key: string, id: string }>
  /** Of a pull request that can be linked to the project's cards. */
  pullRequestUrl: () => Promise<string>
  /** The id of an account that is a member of the project with the Viewer role. */
  member: () => Promise<string>
  /** The id of an account that is not in the project. */
  stranger: string
  /** Every active custom field id of the project. */
  fieldIds: () => Promise<string[]>
  /** Every status id of the project, in board order. */
  statusIds: () => Promise<string[]>
  /** Every card type id of the project, in menu order. */
  cardTypeIds: () => Promise<string[]>
}

export interface AccessRequest {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  /** After /api/. */
  path: string
  body?: object
}

type Build = (f: AccessFixture) => AccessRequest | Promise<AccessRequest>

export type AccessRule
  /** Answers without signing in. */
  = | { access: 'public', request: Build }
  /** Any signed-in person; the role of a project plays no part. `token`: an API token may call it too, or only one with an extra permission. */
    | { access: 'account', token: boolean | 'with permission', accept?: number[], request: Build }
  /** Internal to a page, outside /api/v1: only the browser session counts, and an API token is not even looked at. */
    | { access: 'browser', request: Build }
  /**
   * A project route: `minimum` is the lowest role that may call it. `session`: an API token never may, whatever its scope.
   * `accept`: statuses besides 2xx that the first allowed call may answer, because the fixture cannot be in the right state.
   */
    | { access: 'project', minimum: ProjectMemberRole, session?: true, accept?: number[], emptyForStrangers?: true, request: Build }

const project = (f: AccessFixture, rest = '') => `v1/projects/${f.projectId}${rest}`
const viewer = (request: Build, emptyForStrangers?: true): AccessRule => ({ access: 'project', minimum: 'viewer', emptyForStrangers, request })
const member = (request: Build, accept?: number[]): AccessRule => ({ access: 'project', minimum: 'member', accept, request })
const owner = (request: Build, session?: true): AccessRule => ({ access: 'project', minimum: 'owner', session, request })

/**
 * The access rule of every API handler, keyed by its file under server/api. access-rules.unit.spec.ts fails for a handler
 * without a rule here, and access.e2e.spec.ts calls each one as every role, with a session and with an API token.
 */
export const accessRules: Record<string, AccessRule> = {
  'auth/[...all].ts': { access: 'public', request: () => ({ method: 'GET', path: 'auth/ok' }) },
  'health.get.ts': { access: 'public', request: () => ({ method: 'GET', path: 'health' }) },
  'sign-in-options.get.ts': { access: 'public', request: () => ({ method: 'GET', path: 'sign-in-options' }) },
  'default-themes.get.ts': { access: 'public', request: () => ({ method: 'GET', path: 'default-themes' }) },
  'v1/openapi.json.get.ts': { access: 'public', request: () => ({ method: 'GET', path: 'v1/openapi.json' }) },
  'v1/invites/[secret]/index.get.ts': { access: 'public', request: () => ({ method: 'GET', path: 'v1/invites/no-such-secret' }) },

  'oauth/consent.get.ts': { access: 'browser', request: () => ({ method: 'GET', path: 'oauth/consent' }) },
  'oauth/consent.post.ts': { access: 'browser', request: () => ({ method: 'POST', path: 'oauth/consent', body: { query: '', accept: false } }) },
  'push/index.get.ts': { access: 'browser', request: () => ({ method: 'GET', path: 'push' }) },
  'push/index.post.ts': { access: 'browser', request: () => ({ method: 'POST', path: 'push', body: { endpoint: 'https://push.example.com/access', keys: { p256dh: 'p256dh', auth: 'auth' } } }) },
  'push/subscriptions/[id].delete.ts': { access: 'browser', request: () => ({ method: 'DELETE', path: 'push/subscriptions/00000000-0000-4000-8000-000000000000' }) },
  'oauth/apps/index.get.ts': { access: 'browser', request: () => ({ method: 'GET', path: 'oauth/apps' }) },
  'oauth/apps/[id].delete.ts': { access: 'browser', request: () => ({ method: 'DELETE', path: 'oauth/apps/00000000-0000-4000-8000-000000000000' }) },

  // The e2e build has one connector, the fixture in test/connectors.
  'connectors/[connector]/webhook.post.ts': { access: 'public', request: () => ({ method: 'POST', path: 'connectors/fixture/webhook', body: {} }) },
  'connectors/[connector]/callback.get.ts': { access: 'browser', request: () => ({ method: 'GET', path: 'connectors/fixture/callback' }) },

  'v1/projects/index.get.ts': { access: 'account', token: true, request: () => ({ method: 'GET', path: 'v1/projects' }) },
  'v1/projects/index.post.ts': { access: 'account', token: 'with permission', request: () => ({ method: 'POST', path: 'v1/projects', body: { name: 'Access', prefix: 'ACCX' } }) },
  'v1/card-references.get.ts': { access: 'account', token: true, request: async f => ({ method: 'GET', path: `v1/card-references?key=${await f.card()}` }) },
  'v1/live.get.ts': { access: 'account', token: false, request: () => ({ method: 'GET', path: 'v1/live' }) },
  'v1/reminders/index.get.ts': { access: 'account', token: true, request: () => ({ method: 'GET', path: 'v1/reminders' }) },
  'v1/notifications/index.get.ts': { access: 'account', token: true, request: () => ({ method: 'GET', path: 'v1/notifications' }) },
  'v1/notifications/read.post.ts': { access: 'account', token: true, request: () => ({ method: 'POST', path: 'v1/notifications/read' }) },
  'v1/notifications/[id]/read.put.ts': { access: 'account', token: true, accept: [404], request: () => ({ method: 'PUT', path: 'v1/notifications/00000000-0000-4000-8000-000000000000/read' }) },
  'v1/notifications/[id]/read.delete.ts': { access: 'account', token: true, accept: [404], request: () => ({ method: 'DELETE', path: 'v1/notifications/00000000-0000-4000-8000-000000000000/read' }) },
  // Administrators only besides; admin.e2e.spec.ts holds that line, here the rows just have to refuse API tokens.
  'v1/admin/administrators.get.ts': { access: 'account', token: false, request: () => ({ method: 'GET', path: 'v1/admin/administrators' }) },
  'v1/admin/default-themes.patch.ts': { access: 'account', token: false, accept: [403], request: () => ({ method: 'PATCH', path: 'v1/admin/default-themes', body: {} }) },
  'v1/admin/users/index.get.ts': { access: 'account', token: false, accept: [403], request: () => ({ method: 'GET', path: 'v1/admin/users' }) },
  'v1/admin/users/[id]/admin.put.ts': { access: 'account', token: false, accept: [403], request: f => ({ method: 'PUT', path: `v1/admin/users/${f.stranger}/admin` }) },
  'v1/admin/users/[id]/admin.delete.ts': { access: 'account', token: false, accept: [403], request: f => ({ method: 'DELETE', path: `v1/admin/users/${f.stranger}/admin` }) },
  'v1/connectors.get.ts': { access: 'account', token: false, request: () => ({ method: 'GET', path: 'v1/connectors' }) },
  'v1/admin/connectors/[connector]/index.get.ts': { access: 'account', token: false, accept: [403], request: () => ({ method: 'GET', path: 'v1/admin/connectors/fixture' }) },
  'v1/admin/connectors/[connector]/actions/[action].post.ts': { access: 'account', token: false, accept: [403], request: () => ({ method: 'POST', path: 'v1/admin/connectors/fixture/actions/save', body: {} }) },
  'v1/tokens/index.get.ts': { access: 'account', token: false, request: () => ({ method: 'GET', path: 'v1/tokens' }) },
  'v1/tokens/index.post.ts': { access: 'account', token: false, request: () => ({ method: 'POST', path: 'v1/tokens', body: {} }) },
  'v1/tokens/[id].delete.ts': { access: 'account', token: false, request: () => ({ method: 'DELETE', path: 'v1/tokens/00000000-0000-4000-8000-000000000000' }) },
  'v1/invites/[secret]/join.post.ts': { access: 'account', token: false, request: () => ({ method: 'POST', path: 'v1/invites/no-such-secret/join' }) },

  'v1/projects/[id].get.ts': viewer(f => ({ method: 'GET', path: project(f) })),
  'v1/projects/[id]/overview.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/overview') })),
  'v1/projects/[id]/estimates.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/estimates') })),
  'v1/projects/[id]/past-sprints.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/past-sprints') })),
  'v1/projects/[id]/timeline.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/timeline') })),
  'v1/projects/[id]/board/cards/index.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/board/cards') })),
  'v1/projects/[id]/cards/index.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/cards') })),
  'v1/projects/[id]/cards/table.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/cards/table') })),
  'v1/projects/[id]/cards/search.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/cards/search?q=a') }), true),
  'v1/projects/[id]/custom-fields/index.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/custom-fields') })),
  'v1/projects/[id]/epics/index.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/epics') })),
  'v1/projects/[id]/labels/index.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/labels') })),
  'v1/projects/[id]/members/index.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/members') })),
  'v1/projects/[id]/sections.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/sections') })),
  'v1/projects/[id]/card-types/index.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/card-types') })),
  'v1/projects/[id]/statuses.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/statuses') })),
  'v1/cards/[key].get.ts': viewer(async f => ({ method: 'GET', path: `v1/cards/${await f.card()}` })),
  'v1/cards/[key]/comments/index.get.ts': viewer(async f => ({ method: 'GET', path: `v1/cards/${await f.card()}/comments` })),
  'v1/cards/[key]/events.get.ts': viewer(async f => ({ method: 'GET', path: `v1/cards/${await f.card()}/events` })),
  'v1/cards/[key]/pull-requests/index.get.ts': viewer(async f => ({ method: 'GET', path: `v1/cards/${await f.card()}/pull-requests` })),
  'v1/cards/[key]/attachments/index.get.ts': viewer(async f => ({ method: 'GET', path: `v1/cards/${await f.card()}/attachments` })),
  // attachments.e2e.spec.ts holds the file itself; here the roles count, so a JSON body and an unknown id do.
  'v1/cards/[key]/attachments/index.post.ts': member(async f => ({ method: 'POST', path: `v1/cards/${await f.card()}/attachments?name=a`, body: {} }), [400]),
  'v1/cards/[key]/attachments/[attachmentId].get.ts': { access: 'project', minimum: 'viewer', accept: [404], request: async f => ({ method: 'GET', path: `v1/cards/${await f.card()}/attachments/00000000-0000-4000-8000-000000000000` }) },
  'v1/cards/[key]/attachments/[attachmentId].delete.ts': member(async f => ({ method: 'DELETE', path: `v1/cards/${await f.card()}/attachments/00000000-0000-4000-8000-000000000000` }), [404]),
  'v1/cards/[key]/links/index.get.ts': viewer(async f => ({ method: 'GET', path: `v1/cards/${await f.card()}/links` })),
  'v1/cards/[key]/reminders/index.get.ts': viewer(async f => ({ method: 'GET', path: `v1/cards/${await f.card()}/reminders` })),

  'v1/cards/[key]/watch.put.ts': viewer(async f => ({ method: 'PUT', path: `v1/cards/${await f.card()}/watch` })),
  'v1/cards/[key]/watch.delete.ts': viewer(async f => ({ method: 'DELETE', path: `v1/cards/${await f.card()}/watch` })),
  'v1/projects/[id]/mentionable.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/mentionable') })),
  'v1/projects/[id]/assignees.get.ts': member(f => ({ method: 'GET', path: project(f, '/assignees') })),
  'v1/projects/[id]/cards/index.post.ts': member(f => ({ method: 'POST', path: project(f, '/cards'), body: { title: 'Made' } })),
  'v1/projects/[id]/epics/index.post.ts': member(f => ({ method: 'POST', path: project(f, '/epics'), body: { title: 'Made' } })),
  'v1/projects/[id]/backlog/cards.patch.ts': member(async f => ({ method: 'PATCH', path: project(f, '/backlog/cards'), body: { fromSection: 'inbox', toSection: 'refined', cardKeys: [await f.card()] } }), [409]),
  'v1/projects/[id]/labels/index.post.ts': member(f => ({ method: 'POST', path: project(f, '/labels'), body: { name: `Made ${Math.random()}` } })),
  'v1/projects/[id]/labels/[labelId].patch.ts': member(async f => ({ method: 'PATCH', path: project(f, `/labels/${await f.label()}`), body: { color: 'blue' } })),
  'v1/projects/[id]/sections.post.ts': member(f => ({ method: 'POST', path: project(f, '/sections'), body: { name: `Made ${Math.random()}` } })),
  'v1/projects/[id]/sections/[key].patch.ts': member(async f => ({ method: 'PATCH', path: project(f, `/sections/${await f.section()}`), body: { name: `Renamed ${Math.random()}` } })),
  'v1/projects/[id]/sections/[key].delete.ts': member(async f => ({ method: 'DELETE', path: project(f, `/sections/${await f.section()}`), body: {} })),
  'v1/projects/[id]/sections/[key]/position.patch.ts': member(async f => ({ method: 'PATCH', path: project(f, `/sections/${await f.section()}/position`), body: { beforeKey: null } })),
  'v1/projects/[id]/sections/[key]/type.patch.ts': member(async f => ({ method: 'PATCH', path: project(f, `/sections/${await f.section()}/type`), body: { type: 'list' } })),
  'v1/projects/[id]/sections/[key]/start.post.ts': member(async f => ({ method: 'POST', path: project(f, `/sections/${await f.section()}/start`), body: { endDate: '2099-01-01' } }), [409, 422]),
  'v1/projects/[id]/sections/[key]/complete.post.ts': member(async f => ({ method: 'POST', path: project(f, `/sections/${await f.section()}/complete`), body: {} }), [409, 422]),
  'v1/cards/[key].patch.ts': member(async f => ({ method: 'PATCH', path: `v1/cards/${await f.card()}`, body: { title: 'Renamed' } })),
  'v1/cards/[key].delete.ts': member(async f => ({ method: 'DELETE', path: `v1/cards/${await f.card()}` }), [409, 422]),
  'v1/cards/[key]/archive.post.ts': member(async f => ({ method: 'POST', path: `v1/cards/${await f.card()}/archive` }), [422]),
  'v1/cards/[key]/restore.post.ts': member(async f => ({ method: 'POST', path: `v1/cards/${await f.card()}/restore` }), [422]),
  'v1/cards/[key]/epic.patch.ts': member(async f => ({ method: 'PATCH', path: `v1/cards/${await f.card()}/epic`, body: { epicKey: await f.epic() } })),
  'v1/cards/[key]/position.patch.ts': member(async f => ({ method: 'PATCH', path: `v1/cards/${await f.card()}/position`, body: { backlogSection: 'refined', beforeCardKey: null } })),
  'v1/cards/[key]/comments/index.post.ts': member(async f => ({ method: 'POST', path: `v1/cards/${await f.card()}/comments`, body: { body: 'Hello' } })),
  // The comment is the Owner's: a Member may only change their own, which comment unit specs cover.
  'v1/cards/[key]/comments/[commentId].patch.ts': owner(async (f) => {
    const comment = await f.comment()
    return { method: 'PATCH', path: `v1/cards/${comment.key}/comments/${comment.id}`, body: { body: 'Edited' } }
  }),
  'v1/cards/[key]/comments/[commentId].delete.ts': owner(async (f) => {
    const comment = await f.comment()
    return { method: 'DELETE', path: `v1/cards/${comment.key}/comments/${comment.id}` }
  }),
  'v1/cards/[key]/comments/[commentId]/reactions/[emoji].put.ts': member(async (f) => {
    const comment = await f.comment()
    return { method: 'PUT', path: `v1/cards/${comment.key}/comments/${comment.id}/reactions/${encodeURIComponent('👍')}` }
  }),
  'v1/cards/[key]/comments/[commentId]/reactions/[emoji].delete.ts': member(async (f) => {
    const comment = await f.comment()
    return { method: 'DELETE', path: `v1/cards/${comment.key}/comments/${comment.id}/reactions/${encodeURIComponent('👍')}` }
  }),
  'v1/cards/[key]/labels/[labelId].put.ts': member(async f => ({ method: 'PUT', path: `v1/cards/${await f.card()}/labels/${await f.label()}` })),
  'v1/cards/[key]/labels/[labelId].delete.ts': member(async f => ({ method: 'DELETE', path: `v1/cards/${await f.card()}/labels/${await f.label()}` })),
  'v1/cards/[key]/pull-requests/index.post.ts': member(async f => ({ method: 'POST', path: `v1/cards/${await f.card()}/pull-requests`, body: { url: await f.pullRequestUrl() } })),
  'v1/cards/[key]/pull-requests/[pullRequestId].delete.ts': member(async (f) => {
    const { key, id } = await f.pullRequest()
    return { method: 'DELETE', path: `v1/cards/${key}/pull-requests/${id}` }
  }),
  'v1/cards/[key]/links/index.post.ts': member(async f => ({ method: 'POST', path: `v1/cards/${await f.card()}/links`, body: { target: await f.card(), kind: 'relates_to' } })),
  'v1/cards/[key]/links/[linkId].delete.ts': member(async (f) => {
    const link = await f.link()
    return { method: 'DELETE', path: `v1/cards/${link.key}/links/${link.id}` }
  }),
  'v1/cards/[key]/reminders/index.post.ts': member(async f => ({ method: 'POST', path: `v1/cards/${await f.card()}/reminders`, body: { at: '2030-01-01T09:00:00Z', timeZone: 'UTC' } })),
  'v1/cards/[key]/reminders/[reminderId].patch.ts': member(async (f) => {
    const { key, id } = await f.reminder()
    return { method: 'PATCH', path: `v1/cards/${key}/reminders/${id}`, body: { note: 'Changed' } }
  }),
  'v1/cards/[key]/reminders/[reminderId]/snooze.post.ts': member(async (f) => {
    const { key, id } = await f.reminder()
    return { method: 'POST', path: `v1/cards/${key}/reminders/${id}/snooze`, body: { until: '2030-01-02T09:00:00Z' } }
  }),
  'v1/cards/[key]/reminders/[reminderId]/complete.post.ts': member(async (f) => {
    const { key, id } = await f.reminder()
    return { method: 'POST', path: `v1/cards/${key}/reminders/${id}/complete`, body: { at: '2030-01-01T09:00:00Z' } }
  }),
  'v1/cards/[key]/reminders/[reminderId].delete.ts': member(async (f) => {
    const { key, id } = await f.reminder()
    return { method: 'DELETE', path: `v1/cards/${key}/reminders/${id}` }
  }),
  'v1/cards/[key]/tasks/index.post.ts': member(async f => ({ method: 'POST', path: `v1/cards/${await f.card()}/tasks`, body: { title: 'Made' } })),
  'v1/cards/[key]/tasks/position.patch.ts': member(async f => ({ method: 'PATCH', path: `v1/cards/${await f.task()}/tasks/position`, body: { beforeTaskKey: null } })),

  'v1/projects/[id]/connectors/[connector]/index.get.ts': { access: 'project', minimum: 'viewer', session: true, request: f => ({ method: 'GET', path: project(f, '/connectors/fixture') }) },
  'v1/projects/[id]/connectors/[connector]/actions/[action].post.ts': owner(f => ({ method: 'POST', path: project(f, '/connectors/fixture/actions/save'), body: {} }), true),
  'v1/projects/[id].patch.ts': owner(f => ({ method: 'PATCH', path: project(f), body: { name: 'Renamed' } })),
  // Restore comes right after archive, so the rest of the table finds the project as it was.
  'v1/projects/[id]/archive.post.ts': owner(f => ({ method: 'POST', path: project(f, '/archive') })),
  'v1/projects/[id]/restore.post.ts': owner(f => ({ method: 'POST', path: project(f, '/restore') })),
  'v1/projects/[id]/board.patch.ts': owner(f => ({ method: 'PATCH', path: project(f, '/board'), body: { sectionKey: 'inbox' } })),
  'v1/projects/[id]/mode.patch.ts': owner(f => ({ method: 'PATCH', path: project(f, '/mode'), body: { mode: 'kanban' } })),
  'v1/projects/[id]/custom-fields/index.post.ts': owner(f => ({ method: 'POST', path: project(f, '/custom-fields'), body: { name: `Made ${Math.random()}`.slice(0, 20), type: 'text' } })),
  'v1/projects/[id]/custom-fields/[fieldId].patch.ts': owner(async f => ({ method: 'PATCH', path: project(f, `/custom-fields/${await f.field()}`), body: { showOnCard: false } })),
  'v1/projects/[id]/custom-fields/order.put.ts': owner(async (f) => {
    await f.field()
    return { method: 'PUT', path: project(f, '/custom-fields/order'), body: { ids: await f.fieldIds() } }
  }),
  'v1/projects/[id]/card-types/index.post.ts': owner((f) => {
    const name = `Made ${Math.random()}`.slice(0, 30)
    return { method: 'POST', path: project(f, '/card-types'), body: { level: 'issue', name, pluralName: name, icon: 'star', color: 'blue' } }
  }),
  'v1/projects/[id]/card-types/[typeId].patch.ts': owner(async f => ({ method: 'PATCH', path: project(f, `/card-types/${await f.cardType()}`), body: { color: 'red' } })),
  'v1/projects/[id]/card-types/[typeId].delete.ts': owner(async f => ({ method: 'DELETE', path: project(f, `/card-types/${await f.cardType()}`) })),
  'v1/projects/[id]/card-types/order.put.ts': owner(async f => ({ method: 'PUT', path: project(f, '/card-types/order'), body: { ids: await f.cardTypeIds() } })),
  'v1/projects/[id]/statuses.post.ts': owner(f => ({ method: 'POST', path: project(f, '/statuses'), body: { name: `Made ${Math.random()}`.slice(0, 30), category: 'todo' } })),
  'v1/projects/[id]/statuses/[statusId].patch.ts': owner(async f => ({ method: 'PATCH', path: project(f, `/statuses/${await f.status()}`), body: { category: 'in_progress' } })),
  'v1/projects/[id]/statuses/[statusId].delete.ts': owner(async f => ({ method: 'DELETE', path: project(f, `/statuses/${await f.status()}`) })),
  'v1/projects/[id]/statuses/order.put.ts': owner(async f => ({ method: 'PUT', path: project(f, '/statuses/order'), body: { ids: await f.statusIds() } })),
  'v1/projects/[id]/members/index.post.ts': owner(f => ({ method: 'POST', path: project(f, '/members'), body: { userId: f.stranger, role: 'viewer' } }), true),
  'v1/projects/[id]/members/[userId].patch.ts': owner(async f => ({ method: 'PATCH', path: project(f, `/members/${await f.member()}`), body: { role: 'member' } }), true),
  'v1/projects/[id]/members/[userId].delete.ts': owner(async f => ({ method: 'DELETE', path: project(f, `/members/${await f.member()}`) }), true),
  'v1/projects/[id]/people.get.ts': owner(f => ({ method: 'GET', path: project(f, '/people?q=nobody@example.com') }), true),
  'v1/projects/[id]/pull-request-rules.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/pull-request-rules') })),
  'v1/projects/[id]/pull-request-rules.patch.ts': owner(f => ({ method: 'PATCH', path: project(f, '/pull-request-rules'), body: { merged: null } })),
  'v1/projects/[id]/repositories/index.get.ts': viewer(f => ({ method: 'GET', path: project(f, '/repositories') })),
  'v1/projects/[id]/repositories/[repositoryId].delete.ts': owner(async f => ({ method: 'DELETE', path: project(f, `/repositories/${await f.repository()}`) })),

  'v1/projects/[id]/invites/index.get.ts': owner(f => ({ method: 'GET', path: project(f, '/invites') }), true),
  'v1/projects/[id]/invites/index.post.ts': owner(f => ({ method: 'POST', path: project(f, '/invites'), body: { role: 'viewer', expiresInDays: 7, maxUses: 1 } }), true),
  'v1/projects/[id]/invites/[inviteId].delete.ts': owner(async f => ({ method: 'DELETE', path: project(f, `/invites/${await f.invite()}`) }), true),
  'v1/projects/[id]/agents/index.get.ts': owner(f => ({ method: 'GET', path: project(f, '/agents') }), true),
  'v1/projects/[id]/agents/index.post.ts': owner(f => ({ method: 'POST', path: project(f, '/agents'), body: { name: 'Bot', role: 'viewer' } }), true),
  'v1/projects/[id]/agents/[agentId].patch.ts': owner(async f => ({ method: 'PATCH', path: project(f, `/agents/${await f.agent()}`), body: { role: 'member' } }), true),
  'v1/projects/[id]/agents/[agentId].delete.ts': owner(async f => ({ method: 'DELETE', path: project(f, `/agents/${await f.agent()}`) }), true),
  'v1/projects/[id]/agents/[agentId]/token.post.ts': owner(async f => ({ method: 'POST', path: project(f, `/agents/${await f.agent()}/token`), body: {} }), true)
}
