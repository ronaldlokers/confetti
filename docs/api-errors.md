# Versioned API errors

Requests to `/api/v1/` and refused requests to the [MCP server](mcp.md) use the HTTP status and one JSON error object. Branch on `error.code`. The English `message` can change. Validation errors may include `details`, an array of field paths. Each path contains field names and zero-based array indexes.

A request with an empty card title returns HTTP 400.

```json
{
  "error": {
    "code": "validation",
    "message": "Validation failed",
    "details": [{ "path": ["title"] }]
  }
}
```

| HTTP status | Code | Meaning |
| --- | --- | --- |
| 400 | `validation` | Invalid JSON, fields, query parameters or `Idempotency-Key` |
| 401 | `unauthenticated` | Missing session, invalid credentials or a token in the URL |
| 403 | `forbidden` | A token lacks the required scope, the operation requires a session, or the person's project role does not allow the action |
| 404 | `not_found` | The resource is missing or the person has no role in its project |
| 409 | `conflict` | A name or prefix is taken, the backlog changed before a move, a resource is archived, a link repeats or creates a blocking cycle, a blocker prevents a status change, or an `Idempotency-Key` was used for another request |
| 422 | `validation` | The input breaks a business rule, such as archiving a task independently or assigning an issue to an archived epic |
| 429 | `rate_limited` | Too many requests, such as searches for people to add |
| 5xx | `internal_error` | Unexpected failure with internal details withheld |

An explicit bearer credential takes precedence over session cookies. Listing projects returns only readable projects. Creating projects and managing tokens, members, invite links and agents require a browser session. A token never does more than the role of the person or agent it belongs to: a read or write outside its scope, or one the role does not allow, returns 403. A project the person or agent is not a member of returns 404 for both clients. Removing or lowering the last Owner of a project returns 409.
