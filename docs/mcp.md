# MCP server

Confetti has a [Model Context Protocol](https://modelcontextprotocol.io) server at `/mcp`, so an AI tool such as Claude Code, Codex or Cursor can read your projects. It runs inside Confetti and speaks Streamable HTTP; there is nothing else to install. The tools only read.

## Connect a client

1. Create a token with **read** permission for the projects the client may see, under **Account → API tokens**. Or add an agent under **Project settings** and use its token, so the client has its own name and role in that project.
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

| Tool | Reads |
| --- | --- |
| `listProjects` | The projects the token may read |
| `listSections` | The backlog sections and sprints of a project |
| `listStatuses`, `listLabels`, `listEpics`, `listMembers` | What the cards of a project refer to, and the people and agents in it |
| `listPastSprints` | The completed sprints with their cards |
| `listBacklogCards`, `listBoardCards` | The backlog and the board, with the same filters as in Confetti |
| `searchCards` | Cards by a part of their key or title |
| `getCard` | One card with its description, tasks, labels, assignees and watchers |
| `listComments`, `listCardEvents`, `listCardLinks` | The comments, history and links of a card |

`project` takes a project prefix such as `CF`, or the project ID. `key` takes a card key such as `CF-42`.

## Permissions and errors

A tool can never read more than the token can over REST: only the projects it has read permission for, and never more than the role of its person or agent. A changed role or a revoked token applies to the next call.

A refused call returns the [standard error object](api-errors.md) as a tool error, for example `forbidden` for a project outside the token's scope. A prefix that belongs to none of the token's projects returns `not_found`. A missing or invalid token gets HTTP 401 before any tool runs.
