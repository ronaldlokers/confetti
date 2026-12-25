# MCP server

Confetti has a [Model Context Protocol](https://modelcontextprotocol.io) server at `/mcp`, so an AI tool such as Claude Code, Codex or Cursor can read and change your projects. It runs inside Confetti and speaks Streamable HTTP; there is nothing else to install. No tool deletes or archives a card.

## Connect a client

1. Create a token under **Account → API tokens**, with **read** permission for the projects the client may see and **write** permission for those it may change. Or add an agent under **Project settings** and use its token, so the client has its own name and role in that project.
2. Add the server to your client with the address of your own instance and the token.

A client sends the token as `Authorization: Bearer <token>`. A browser session does not work here, and neither does a token in the URL. Keep the token out of files you commit.

### Claude Code

```bash
claude mcp add --transport http confetti \
  https://confetti.example.com/mcp \
  --header "Authorization: Bearer <token>"
```

### Codex

Set `CONFETTI_TOKEN` in your environment and add this to `~/.codex/config.toml`:

```toml
[mcp_servers.confetti]
url = "https://confetti.example.com/mcp"
bearer_token_env_var = "CONFETTI_TOKEN"
```

### Cursor

Add this to `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "confetti": {
      "url": "https://confetti.example.com/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

## Tools

Each tool is an operation of the REST API with the same name, filters and JSON response. The API reference at `/docs/api` on your instance describes them in full.

### Read

| Tool | Reads |
| --- | --- |
| `listProjects` | The projects the token may read |
| `listSections` | The backlog sections and sprints of a project |
| `listStatuses`, `listLabels`, `listCustomFields`, `listEpics`, `listMembers` | What the cards of a project refer to, and the people and agents in it |
| `listPastSprints` | The completed sprints with their cards |
| `listBacklogCards`, `listBoardCards` | The backlog and the board, with the same filters as in Confetti |
| `searchCards` | Cards by a part of their key or title |
| `getCard` | One card with its description, tasks, labels, assignees and watchers |
| `listComments`, `listCardEvents`, `listCardLinks` | The comments, history and links of a card |

### Write

A client only gets these tools when its token may write to at least one project.

| Tool | Changes |
| --- | --- |
| `createCard`, `createEpic`, `createTask` | Adds an issue, an epic, or a task on an issue |
| `updateCard` | The title, description, status, assignees, custom fields and other fields of a card |
| `moveCard`, `moveBacklogCards` | Puts one issue in a section at a given place, or moves several cards to another section |
| `setCardEpic` | Puts an issue in an epic, or takes it out |
| `addCardLabel`, `removeCardLabel` | The labels of a card |
| `createComment`, `updateComment` | Adds a comment, or edits one the client wrote |
| `createCardLink`, `deleteCardLink` | Links two cards, or removes the link |

The history of a card shows each change under the name of the token's person or agent.

The tools that create a card, epic, task or comment require an `idempotencyKey`: a new unique value for each item, up to 255 ASCII characters without spaces. If an answer gets lost, the client repeats the call with the same value within 24 hours, gets the first answer and creates nothing twice.

`project` takes a project prefix such as `CF`, or the project ID. `key` takes a card key such as `CF-42`.

## Permissions and errors

A tool can never do more than the token can over REST: it reads only the projects with read permission, changes only those with write permission, and never does more than the role of its person or agent. A changed role or a revoked token applies to the next call.

A refused call returns the [standard error object](api-errors.md) as a tool error, for example `forbidden` for a project outside the token's scope. A prefix that belongs to none of the token's projects returns `not_found`. A missing or invalid token gets HTTP 401 before any tool runs.
