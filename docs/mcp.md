# MCP server

Confetti has a [Model Context Protocol](https://modelcontextprotocol.io) server at `/mcp`, so an AI tool such as Claude Code, Codex or Cursor can read and change your projects. It runs inside Confetti and speaks Streamable HTTP; there is nothing else to install. No tool permanently deletes a card.

## Connect a client

There are two ways. Sign in from the app if it supports that, as Claude, ChatGPT and Claude Code do. Use a token for a client that does not, for a script, or for an agent with its own name.

### Sign in

1. Add a connector or MCP server in your app with the address of your instance, such as `https://confetti.example.com/mcp`. Leave a client ID and secret empty. In Claude Code:

   ```bash
   claude mcp add --transport http confetti https://confetti.example.com/mcp
   ```

   Then run `/mcp` and choose to sign in.
2. Sign in to Confetti. Every sign-in method of your instance works.
3. Check the app's address and where it sends you, choose **Read** and **Write** per project, tick **Create new projects** if the app may do that, and press **Allow access**. Nothing is ticked the first time.

The app acts as you, so its changes show your name. It stays connected until it has not been used for 30 days. To change what it may access, connect it again: your current choices are ticked, and allowing replaces them. To take its access away, revoke it under **Account → Connected apps**.

This needs `https://` in `CONFETTI_URL` (or `http://localhost`), and Confetti must be able to reach the internet to read the app's details. Claude and ChatGPT on the web connect from their own servers, so your instance must be reachable from the internet for them. See [Sign in to MCP with OAuth](mcp-oauth.md) for the details and the security review.

### Use a token

1. Create a token under **Account → API tokens**, with **read** permission for the projects the client may see and **write** permission for those it may change. Tick **Create new projects** if the client may do that. Or add an agent under **Project settings** and use its token, so the client has its own name and role in that project.
2. Copy the setup for Claude Code, Codex or Cursor from the dialog that shows the token. The [README](../README.md#connect-an-ai-tool) shows the same setup.

A client sends the token as `Authorization: Bearer <token>`. A browser session does not work here, and neither does a token in the URL. Keep the token out of files you commit.

## Tools

Each tool is an operation of the REST API with the same name, filters and JSON response. The API reference at `/docs/api` on your instance describes them in full.

### Read

| Tool | Reads |
| --- | --- |
| `listProjects` | The projects the client may read |
| `getProject`, `getProjectOverview`, `listProjectEvents` | One project, its throughput and recent work, and its history |
| `listSections` | The backlog sections and sprints of a project |
| `getProjectEstimates` | The estimate totals per backlog section |
| `listStatuses`, `listCardTypes`, `listLabels`, `listCustomFields`, `listEpics`, `listMembers` | What the cards of a project refer to, and the people and agents in it |
| `listRepositories` | The repositories connected to a project |
| `listPastSprints` | The completed sprints with their cards |
| `listBacklogCards`, `listBoardCards` | The backlog and the board, with the same filters as in Confetti |
| `listTableCards` | All issues sorted by one column, a page at a time |
| `searchCards` | Cards by a part of their key or title |
| `getCard` | One card with its description, tasks, labels, assignees and watchers |
| `listComments`, `listCardEvents`, `listCardLinks`, `listCardPullRequests`, `listReminders` | The comments, history, links, pull requests and reminders of a card |
| `listNotifications` | The notifications of the token's person in the projects it may read, with their unread count. Agents get none |

### Write

A client only gets these tools when it may write to at least one project or create one.

| Tool | Changes |
| --- | --- |
| `createCard`, `createEpic`, `createTask` | Adds an issue, an epic, or a task on an issue |
| `updateCard` | The title, description, status, assignees, custom fields and other fields of a card, or its type (`cardTypeId`) |
| `moveCard`, `moveBacklogCards` | Puts one issue in a section at a given place, or moves several cards to another section |
| `setCardEpic` | Puts an issue in an epic, or takes it out |
| `addCardLabel`, `removeCardLabel` | The labels of a card |
| `createComment`, `updateComment`, `deleteComment` | Adds a comment, edits one the client wrote, or deletes one. A Member deletes their own, an Owner any |
| `addReaction`, `removeReaction` | Emoji reactions on a comment |
| `createCardLink`, `deleteCardLink` | Links two cards, or removes the link |
| `createReminder`, `updateReminder`, `deleteReminder` | Adds a reminder to a card, at a fixed time or relative to a date, changes it or deletes it |
| `completeReminder`, `snoozeReminder` | Completes or snoozes a reminder, for everyone |
| `linkPullRequest`, `unlinkPullRequest` | Links a pull request to a card by its address, or removes it |
| `moveTask` | Reorders a task within its issue |
| `archiveCard`, `restoreCard` | Archives a card, or brings it back. No tool deletes a card |
| `watchCard`, `unwatchCard` | Whether the client's person or agent watches a card |
| `createSection`, `renameSection`, `moveSection`, `setSectionType`, `deleteSection` | The backlog sections and planned sprints. Deleting one moves its cards to another |
| `startSprint`, `completeSprint` | Starts a planned sprint, or completes the active one |
| `createStatus`, `updateStatus`, `orderStatuses`, `deleteStatus` | The statuses of the board |
| `createCustomField`, `updateCustomField`, `orderCustomFields` | The custom fields, archiving and restoring included |
| `createCardType`, `updateCardType`, `orderCardTypes`, `deleteCardType` | The card types of a project, archiving and restoring included |
| `createLabel`, `updateLabel` | The labels of a project, archiving and restoring included |
| `setProjectMode`, `setBoardSection` | Kanban or sprints, and the section that feeds a kanban board |
| `disconnectRepository` | Disconnects a repository from a project. Connecting one happens in the project settings |
| `createProject` | Adds a project, owned by the token's person. Only listed with the permission to create projects |
| `updateProject` | Renames a project. The prefix never changes |
| `archiveProject`, `restoreProject` | Archives a project, or brings it back |
| `readNotification`, `unreadNotification`, `readAllNotifications` | Marks notifications read or unread, in the projects the token may write |

A tool needs the same role as its REST call, so many of the project tools only work for an Owner.

The history of a card shows each change under the name of the token's person or agent.

The tools that create something (a project, card, epic, task, reminder, comment, section, status, label, card type or custom field) require an `idempotencyKey`: a new unique value for each item, up to 255 ASCII characters without spaces. If an answer gets lost, the client repeats the call with the same value within 24 hours, gets the first answer and creates nothing twice.

`project` takes a project prefix such as `CF`, or the project ID. `key` takes a card key such as `CF-42`.

## Permissions and errors

For an app you signed in to, read "token" below as what you allowed on the consent page.

A tool can never do more than the token can over REST: it reads only the projects with read permission, changes only those with write permission, and never does more than the role of its person or agent. A changed role or a revoked token applies to the next call.

Creating projects is a permission of its own, off unless you tick it. A project the client creates is added to its token with read and write permission. The permission gives no access to projects that exist already, and an agent's token never has it.

A refused call returns the [standard error object](api-errors.md) as a tool error, for example `forbidden` for a project outside the token's scope. A prefix that belongs to none of the token's projects returns `not_found`. A missing or invalid token gets HTTP 401 before any tool runs, with a header that tells an app where to sign in.
