# Confetti roadmap

The roadmap records Confetti's product direction and intended delivery sequence. Later phases are refined as the product evolves.

## V1 — Core workflow

V1 delivers one end-to-end workflow: a user creates a private project with a prefix, manages stable-keyed cards in an explicitly ordered backlog, moves them through one implicit board, manages card tasks and reviews a transactional activity timeline.

The same core operations are available through a small authenticated REST API. The release includes focused authorization, application-service and browser tests, CI, a reproducible deployment and user and operator documentation. Backlog sections are user-defined, starting with `Inbox`, `Refined` and `Ready`. A project works in kanban mode, where one section feeds the board, or in sprints, where planned sections are started one at a time and completed with an explicit destination for unfinished work. The board statuses stay fixed: `To Do`, `In Progress` and `Done`.

## Available in v1.2.0

Projects have labels, epics, backlog sorting and filters on the backlog and board. The card timeline combines Markdown comments, emoji reactions and activity. Descriptions and comments support card references and emoji shortcuts.

Issues, epics and projects can be archived and restored. Undo is available for six seconds after archiving.

## Available in v1.5.0

Projects are shared. Owners add people by name or email address, or share invite links that expire and can be revoked, and give each person the Owner, Member or Viewer role. AI agents join a project as members with their own token and role. API tokens never do more than the role of the person or agent they belong to, and the projects page groups the projects shared with you under the people who shared them.

## Available in v1.6.0

People work on cards together. A card can have several assignees and watchers, descriptions and comments mention people with `@`, and the backlog and board filter by assignee. A bell and an inbox collect mentions, assignments and changes on watched cards. The backlog, the board and an open card follow changes live.

## Available in v1.7.0

AI tools work with Confetti directly. An [MCP server](mcp.md) lets Claude Code, Codex, Cursor and other clients read and change projects and cards. People sign in from the app, choose what it may access per project, and can revoke it from their account; API tokens work too. An OpenAPI document and a built-in API reference describe the whole REST API, and create requests are safe to retry. v1.7.1 adds the MCP tools for sprints, board and project setup, watching, reactions and archiving. v1.7.2 adds the tools to create and rename projects, read estimate totals and handle notifications.

## Available in v1.8.0

A redesigned interface: a top bar with a slim rail, a bottom bar on phones and a new colour theme.

## Available in v1.9.0

An [administrator](../README.md#administrators) role manages settings of the whole installation. The [GitHub connector](github.md) links pull requests to cards, shows their checks and reviews, and moves cards when a pull request opens or merges. [Connectors](connectors.md) describes the contract it is built on.

## Available in v1.10.0

Colour themes. Everyone can pick a light and a dark theme on their account, among them red-green and blue-yellow colour-blind friendly ones, and an administrator chooses the default for people who have not picked one and for the sign-in pages. Toasts and the low ready count carry an icon, so they do not rest on colour alone.

## Available in v1.11.0

Reminders and Today. Set reminders on issues, at a fixed time, repeating daily, weekly or monthly, or relative to a date field, then complete or snooze them. A personal Today page shows what is due across all your projects, with a count in the navigation. Sign-in rate limits follow the visitor's address [behind a reverse proxy](../README.md#behind-a-reverse-proxy-with-https).

## Available in v1.12.0

A browser or phone can get a notification when a reminder is due, even when Confetti is closed. A project table lists its issues with their custom fields and edits values in place, and the backlog and board filter by those fields. A range field type holds dates, numbers or amounts from and to. Issues, tasks and epics take file attachments. Phones and the card page got design fixes.

## After V1 — Organize expansion

### Custom fields MVP (CF-564)

Track job applications using existing issues. The [scope and design decisions](custom-fields.md) cover project field settings, issue values, REST access, activity history and selected values on board cards.

### Follow-up work

Custom field filtering and a table view shipped in v1.12.0. Later work includes custom card types, custom relationship types, multiple saved boards, calendar and timeline views and reusable project templates. Explore dashboards, automations, calculated fields and custom terminology separately.

This expansion also brings cross-project transfers with historical key aliases and a broader REST API. Self-hosting hardening, MFA and recovery follow when their operational cost is justified.

## Phase 2 — Collaborate & Deliver

Project membership for people and AI agents, invite links and fixed project roles shipped in v1.5.0. Multiple assignees, watchers, mentions, in-app notifications and live updates followed in v1.6.0. Collaboration continues with groups and resource-scoped permission policies.

Releases and milestones remain independent of board and sprint membership. An internal integration SDK prototype uses real application services and events.

## Phase 3 — Measure & Improve

Event-derived reporting supports availability and capacity planning, guided sprint planning, guided retrospectives, retrospective actions that become cards, burndown and burnup, velocity, cycle time, cumulative flow, release forecasting and contextual recommendations.

Planning and analytics remain useful without requiring an AI provider. Compatibility tests stabilize internal SDK contracts.

## Phase 4 — Connect & Extend

The public REST API expands and stabilizes alongside signed webhooks, reliable event delivery and independently versioned TypeScript API-client and integration-SDK packages.

The extension ecosystem includes manifests, declared capabilities, lifecycle management, encrypted secrets, isolated execution outside the Nuxt/Nitro process, private and community integrations, discovery, developer tooling and compatibility tests. Official integrations use the same contracts.

## Phase 5 — Intelligence

An embedded, provider-independent AI assistant reuses existing application services and tool contracts. It supports conversational card and task management, backlog refinement, sprint-planning assistance, analytics explanations, retrospective summaries and controlled automation.

Every mutation remains subject to existing permissions, scoped credentials, explicit approval where appropriate and an auditable domain event.
