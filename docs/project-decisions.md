# Confetti decisions

Working notes to keep the project focused and consistent.

## Goal

Confetti is a project-management application that helps people organise work without unnecessary process or complexity.

The product's tagline is **Bring order to the party.**

## Product

Confetti helps people organise work without turning project management into a job of its own.

See [custom fields and future workflow decisions](custom-fields.md) for the planned extension to this model.

### Core model

This describes the intended product model. The current scope is listed below.

- A project is the private collaboration boundary and represents the team workspace.
- Each project owns one ordered backlog, shared statuses, labels and cards.
- Cards belong to projects, not boards. Boards are filtered views of project cards.
- A card has one canonical status and one project-wide rank, so changes appear consistently on every board.
- Backlog sections are configurable. A section is a list or a sprint, and a card is in exactly one section. In kanban mode one section feeds the board; in sprint mode the active sprint does.
- Project prefixes and project-local card numbers produce keys such as `CF-42`. Prefixes are unique per installation and immutable in V1, and card numbers are never reused. Moving a card to another project later assigns a new key while every previous key remains a permanent alias.
- `Done` and `Archived` are distinct lifecycle states. Archiving is recoverable; deleting is permanent. Deleting a card removes it and its tasks, while the project history keeps its key and title, and the key is never reused. Archiving an issue includes its tasks. Archiving an epic preserves its issue links. Projects with an active sprint cannot be archived.
- A sprint is a backlog section that is planned, active or completed. A project has at most one active sprint, and unfinished work requires an explicit destination when the sprint completes.
- Epics group issues and issues have ordered tasks. Every card has one of the project's card types, of one of three kinds: Collections (Epic), Main (Issue, Story, Bug) and Steps (Task). The API accepts `cardTypeId` (a Main type) on issue creation, card responses carry `cardType`, and project responses carry `cardTypes`. Owners create, edit, reorder, archive and restore card types through the API and delete those no card has; every level keeps at least one active type, archived types keep their cards but take no new ones, and icons come from a fixed set. A Main type names the Collections types it may sit under and a Steps type the Main types (`parentTypeIds`, `null` for all, the default), and `parentRequired` makes a Main type need an epic; a Steps type always needs its parent. The rules apply when a card is created or its parent changes, so cards from before a rule keep working; a new task takes the first Steps type that allows its parent. The deprecated `issueKind` (`story`, `bug` or `null` for Issue) still works on creation and update. A card's type can be changed, also across kinds, in the web app and with `cardTypeId` on card update (`parentKey` names its new epic or issue). The key, custom field values and history stay; estimate, priority and status that the new kind cannot hold are cleared and recorded in the timeline. A card with tasks or issues cannot change kind, and one with children cannot take a type they may not sit under. Issues and tasks accept `priority` on creation and update (`low`, `medium`, `high`, `urgent` or `null` for None, the default). Issues, tasks and epics accept `dueDate` on creation and update (`YYYY-MM-DD` or `null` to clear). An unfinished card becomes overdue after the due date ends in the viewer’s timezone. Issues accept an optional positive integer `estimate` in points on creation and update (`null` to clear). Backlog section totals include all unarchived issues, including completed issues and those hidden by filters. Issues, tasks and epics can have several assignees, Owners and Members of the project: the API accepts `assigneeIds` on issue creation and on card update (the full list; `[]` clears), and card responses carry `assignees` (`id`, `name`, `image`). Everyone in the project, Viewers included, can watch a card. Its author, assignees and commenters watch automatically for as long as that holds; only a person’s own choice to watch or to stop is stored, and it wins until they choose again. The API sets it for the caller with `PUT` and `DELETE /api/v1/cards/:key/watch` (a Viewer’s API token stays read-only), and the card detail carries `watchers` with a `reason`. Archived cards keep their watchers and refuse changes.
- Descriptions and comments use sanitized Markdown. Issues, tasks and epics can have file attachments of any type, at most 10 MB each, stored in PostgreSQL and downloaded rather than previewed. Images inside descriptions are not supported yet.
- A mention is stored in that Markdown as a link with the person’s id: `[@Mila Bakker](/people/<user id>)`. `/people/…` only identifies the person; no such page exists. It shows the person’s current name, and the stored name for someone who is not in the project. Everyone in the project can be mentioned, Viewers and agents included; `GET /api/v1/projects/:id/mentionable` lists them. A mention notifies the person, as described below; one written inside code is only code and notifies nobody.
- Notifications are stored in Confetti, one row per person per change, and created in the same transaction as the domain event they point to. A person is notified when they are mentioned, assigned or taken off a card, and when a card they watch gets a new comment, a status change or an assignment change. One change gives a person at most one notification, for the strongest reason in that order. The person who made the change and agents get none. Editing a description or comment notifies only the people it newly mentions. Stopping to watch a card silences the watch notifications only; mentions and assignments still arrive. Watching an issue does not cover its tasks. Changes to the project’s setup notify nobody: deleting a status or changing its category, and someone leaving the project or becoming a Viewer. Deleting a card or comment, or leaving the project, removes the notifications; archiving keeps them. A bell in the top bar shows the unread count and the five newest; the inbox at `/inbox` lists all of them, 50 at a time, and both follow changes live. Opening a notification marks that one read and opens its card, at the comment if it is about one; reaching the card another way changes nothing. `GET /api/v1/notifications` and the endpoints that mark them read also take an API token, which reaches only the notifications of its own projects: listing and counting need read, marking needs write. Agents get no notifications, so their tokens see an empty list. No token setting is involved. Confetti sends no email, and inbox notifications are not pushed.
- A due reminder can also arrive as a push notification, so it reaches you while Confetti is closed. It is off until a person turns it on for a browser or phone under Account, where the others are listed and can be removed; an iPhone or iPad needs the installed app. It shows the card title and the reminder’s note and opens the card. The server checks every minute and reaches the people the reminder shows for on Today. A completed reminder sends nothing, a snoozed one sends again when the snooze ends, and a failed send is retried until the reminder is 24 hours overdue. Signing out turns it off for that browser; an expired session does not.
- Projects start private. Project roles are Owner, Member and Viewer, as described under [Members and roles](#members-and-roles). Administrator is an installation-wide role that gives no access to other people's projects.

### Members and roles

Members shipped in v1.5.0. The rules below describe what was built.

- Viewers read everything in the project. Members also create, edit, move and delete cards, and manage sprints and sections. Owners also manage project settings, members, invite links and agents, and archive the project.
- A project can have several Owners and always has at least one. The last Owner cannot leave, be removed or get a lower role.
- Owners add people by name or email address. The search suggests people they already share a project with; anyone else is found only by their full email address, so people cannot look up strangers.
- Invite links give the Member or Viewer role, never Owner. They expire, can be revoked and work once or several times. A valid link allows registration even when open registration is off.
- Access ends with the next request after someone leaves or is removed, including access through API tokens. Their cards and history stay under their name.
- AI agents are members of one project, with the Member or Viewer role and their own API token. They cannot sign in to the web UI, and the history marks their work as done by an agent.
- Membership lives in Confetti's own table, with fixed roles in code and one shared permission check. Better Auth organizations were rejected because they are built around email invitations and would still need separate work for agents and reusable links. Permissions that each project can configure were rejected as needless complexity for now.

### Current scope (v1.7.2)

- V1 delivers the core workflow defined in [the roadmap](roadmap.md).
- Each project has one implicit board showing active cards by status. A project has its own ordered statuses (new projects start with `To Do`, `In Progress` and `Done`), each in one category: to do, in progress or done. Overviews, sprint progress and completion dates work from the category. A project always keeps at least one status in the to do and one in the done category.
- The backlog starts with the `Inbox`, `Refined` and `Ready` sections. Owners can add, rename, reorder and delete sections, and run the project in kanban mode or in sprints.
- Boards are not stored or configurable yet. A board entity becomes relevant when multiple saved views are introduced.
- English is the only locale, while Nuxt i18n remains in place.
- A small authenticated, versioned REST API uses the same application services as the web UI. An OpenAPI document describes every endpoint, and create requests are safe to retry.
- An MCP server at `/mcp` gives AI tools read and write tools on top of that API. Apps sign in with OAuth, with access chosen per project, or use an API token.
- Typed domain events are stored transactionally and appear alongside editable comments and emoji reactions in the card timeline. Descriptions and comments support inline card references and mentions.
- Projects are shared with people and AI agents through members, invite links and the fixed roles above; every API token is capped by the role of the person or agent it belongs to. Apps that signed a person in are capped the same way, and are listed under their account, where they can be revoked.
- Cards have several assignees and watchers. Mentions, assignments and changes on watched cards create in-app notifications, and open pages follow changes live.
- The application and PostgreSQL have a reproducible deployment path.

### Planned work

- Groups and scoped permissions.
- Multiple boards, saved board filters, board templates and configurable statuses.
- Cross-project transfers, historical key aliases, structured card relationships.
- Administrative MFA and recovery codes.
- Releases, analytics, public extensions and embedded AI.
- Images in descriptions, custom card types, custom estimation schemes and arbitrary board query languages.

## Principles

- The workflow stays fast, visual and uncluttered.
- Useful defaults take priority over configuration.
- Features address real user needs.
- Confetti is a project-management tool. New functionality is generic and set up per project: a use case such as a job search is a project template, not a feature of its own.
- The public API is part of the product from the start.
- Authentication and authorization are enforced on the server.
- Changes are delivered as small vertical slices, normally achievable in one to four hours.
- Architectural foundations are introduced when the first real feature uses them.
- Core workflows meet WCAG 2.2 AA.

## Stack

- Strict TypeScript
- Vue, Nuxt, Nuxt UI and Tailwind CSS
- PostgreSQL with Drizzle ORM and Drizzle Kit
- Zod for validation and shared API contracts
- Better Auth with its Drizzle adapter
- Nuxt i18n with English only
- Vitest, Vue Test Utils and Playwright
- pnpm, with tool versions pinned in `mise.toml`

## Architecture

Confetti remains one repository and one Nuxt application. All external input is validated, API contracts stay separate from database schemas and database constraints form the final integrity boundary.

Retain business records for history and audits, except for what a user deletes on purpose. Deactivate users instead of deleting them, and preserve their references in historical activity. Transient authentication data such as sessions and verification tokens may be deleted. Personal data may be anonymised when required without removing the related business history.

Shared application services support both the web application and versioned REST API. External clients use hashed, revocable, project-scoped personal access tokens. The app serves an OpenAPI document generated from the shared contracts at `/api/v1/openapi.json`, and a public page at `/docs/api` renders it with Scalar. Scalar's request proxy, telemetry and AI features stay off, so tokens typed into the page never leave the instance. Creating a project, card, epic, task, reminder, comment, section, status, label or custom field takes an `Idempotency-Key`: the response is stored for 24 hours per person or agent, in the transaction that creates the item, so a retry returns it and creates nothing. The web app sends one too. The MCP server at `/mcp` runs inside the app and offers tools that read and write, but none that permanently deletes a card. The write tools are listed only for a token that may write somewhere or create projects, and the create tools require an idempotency key as an argument. Each tool calls its REST route in process with the caller's token, so scopes, validation and serialization stay in one place. It accepts tokens only, never a browser session: an API token, or an OAuth access token of an app that a person signed in to. Confetti is the OAuth server for that endpoint and for nothing else. Creating projects is a separate permission of a token or connected app, off by default and never given to an agent; the new project is added to that token or app with read and write, in the transaction that creates it. The person chooses read and write per project on a consent page that no app can skip, and the choice is stored in Confetti, not in the token, so a changed role applies to the next request. See [Sign in to MCP with OAuth](mcp-oauth.md).

Confetti connects to other services through connectors, which are part of the build. The core never names a service. A connector gets and returns plain JSON only, also for its settings and administration pages: it describes them with a small set of building blocks that Confetti checks and draws, so a connector cannot put HTML, styling or scripts in a page. Because nothing but JSON crosses that line, a connector could later run outside Confetti without changing the contract. Confetti itself decides who may open a page or run an action, signs the state of a setup that passes through another site, keeps which repositories a project uses, finds the card keys in the pull requests a connector reports, draws the pull requests of a card from what it saved, and stores the connector's secrets encrypted. What a connector changes on a card is done by a user with the connector's name, which has no account. A link that a person makes or removes by hand wins over the keys in the pull request. Loading connectors at runtime is not planned until one needs it. See [Connectors](connectors.md).

Current state lives in ordinary relational tables. Small, typed and versioned domain events are appended in the same transaction as each completed business operation. Events are immutable and power activity timelines, internal reactions and later integrations; Confetti is not event sourced. Consumers use at-least-once delivery and deduplicate with stable event IDs.

Open pages follow changes live. Database triggers send a PostgreSQL notification when a domain event, a watch or a notification is saved, so it works the same with several copies of Confetti side by side and needs no extra service. Each copy listens and passes it on to the open pages as a server-sent event: to everyone in the project, or to one person. The signal only says that something changed; the page then reads it through the normal API, so access rules stay in one place. A signal can be lost, so pages read everything again when they reconnect. Lists wait while someone drags or saves, a field being edited keeps its text, and when two people edit the same field the last save wins.

The board is an implicit view of the cards in the section that feeds it, grouped by canonical status. Users can filter by label without storing a separate board. When multiple boards are needed, add saved filtered views without changing card ownership or status.

One explicit project-wide card rank defines ordering. Its implementation only changes if concurrent real-world usage shows it is insufficient.

TOTP MFA, recovery codes and a restricted security audit log are not V1 prerequisites.

Domain authorization lives in shared application services so the web UI, REST API and MCP server enforce identical rules. Personal access tokens are hashed, expiring, revocable and scoped by project and capability, with creating projects as a separate permission, and never allow more than the current role of the person or agent they belong to.

## Delivery

The repository is public under the MIT license. Secrets and real personal data are never committed.

Development uses short-lived branches and squash-merged pull requests into protected `main`. CI checks formatting, linting, types, tests and the production build.
