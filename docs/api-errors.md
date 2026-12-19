# Versioned API errors

Requests to `/api/v1/` use the HTTP status and one JSON error object. Branch on `error.code`. The English `message` can change. Validation errors may include `details`, an array of field paths. Each path contains field names and zero-based array indexes.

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
| 400 | `validation` | Invalid JSON, fields or query parameters |
| 401 | `unauthenticated` | Missing session, invalid credentials or a token in the URL |
| 403 | `forbidden` | A token lacks the required scope or the operation requires a session |
| 404 | `not_found` | The resource is missing or belongs to another owner |
| 409 | `conflict` | The prefix or label name is taken, or the backlog changed before a move, or an archived resource blocks a write |
| 422 | `validation` | The input breaks a business rule, such as archiving a task independently or assigning an issue to an archived epic |
| 5xx | `internal_error` | Unexpected failure with internal details withheld |

An explicit bearer credential takes precedence over session cookies. Listing projects returns only readable projects. Creating projects and managing tokens require a browser session. A read or write outside its scope on its owner's project returns 403. Requests for another owner's project return 404 for both clients.
