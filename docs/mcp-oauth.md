# Sign in to MCP with OAuth

An app can connect to the [MCP server](mcp.md) by letting a person sign in to Confetti, without a token to copy. Confetti is then the OAuth authorization server for its own `/mcp` endpoint. This page records what the apps need, how Confetti meets it, and the security review.

## When it is on

OAuth is on when `CONFETTI_URL` is an `https://` address, or `http://` on `localhost` or `127.0.0.1`. Otherwise `/mcp` accepts API tokens only and the metadata addresses below answer 404. There is no separate setting.

## The flow

1. The app calls `/mcp` without a token and gets a 401 whose `WWW-Authenticate` header points to `/.well-known/oauth-protected-resource/mcp`.
2. That document names Confetti as the authorization server, and `/.well-known/oauth-authorization-server` lists its endpoints.
3. The app opens `/api/auth/oauth2/authorize` in the browser. Its client ID is the address of a [client ID metadata document](https://datatracker.ietf.org/doc/draft-ietf-oauth-client-id-metadata-document/), which Confetti fetches and checks.
4. The person signs in with any method the instance offers, and chooses read and write per project, and whether the app may create projects, on `/oauth/consent`.
5. The app exchanges its code for tokens at `/api/auth/oauth2/token` and calls `/mcp`.

| | |
| --- | --- |
| Access token | Valid for 1 hour, for `/mcp` only |
| Refresh token | Replaced at every use; expires after 30 days without use |
| Scopes | `mcp` and `offline_access`. Access per project is chosen in Confetti, not through scopes |
| Client registration | Client ID metadata documents only. There is no dynamic client registration: it is deprecated in MCP and the apps below do not need it |

What a person allowed is stored in Confetti, in `connected_app` and `connected_app_project`. The access token only says who the person and the app are. A project the app creates is added to the choices with read and write. Confetti reads the choices and the person's role on every request, so a changed role or a left project applies to the next call. There is one set of choices per person and app: Claude Code on two computers shares it.

## What Claude and ChatGPT require

Checked on 2026-12-25 in the [Claude connector documentation](https://claude.com/docs/connectors/building/authentication.md) and the [OpenAI Apps SDK documentation](https://developers.openai.com/apps-sdk/build/auth.md).

| Requirement | Claude | ChatGPT | Confetti |
| --- | --- | --- | --- |
| Finding the server | `resource_metadata` in the 401, or the `.well-known` addresses; `resource` must equal the entered URL | The same | Both `.well-known` addresses and the header |
| Client ID metadata documents | Used when the metadata has `client_id_metadata_document_supported` and lists the `none` authentication method | Preferred | Both are present |
| Client authentication | `none` | `private_key_jwt`, or `none` | Both |
| PKCE | S256 | S256, required | S256, required |
| `iss` in the answer to the app (RFC 9207) | Not mentioned | Needed for its fixed client ID and redirect address | Sent with every answer, errors included |
| Refresh | Adds `offline_access` when the server lists it; expects new refresh tokens and `invalid_grant` for a bad one | Not mentioned | All supported |
| Redirect address | `https://claude.ai/api/mcp/auth_callback`; Claude Code uses `localhost` or `127.0.0.1` with any port | `https://chatgpt.com/connector_platform_oauth_redirect` | Read from the app's document |

Both connect from their own servers, so the instance must be reachable from the internet. Claude Code runs on the person's computer and only needs to reach the instance itself.

On the same day Confetti accepted the real metadata documents of Claude, Claude Code and ChatGPT, up to the consent page. The automated tests use app documents of their own and do not connect the real apps.

## Security review

### Redirect addresses

- The address must match one in the app's metadata document exactly. Only the port of a loopback address may differ.
- A document may only list addresses on its own origin or on the person's own machine. The host on the consent page therefore always belongs to whoever receives the code.
- A request with an unknown app or another redirect address shows an error in Confetti and never sends the person on.
- A code works once, only with the PKCE verifier of the app that asked for it.

### Fetching addresses an app supplies

The client ID is a URL that Confetti fetches, so it could be aimed at an internal service. The fetch is limited to:

- HTTPS, a public host name and a real path; no credentials, fragments or dot segments.
- Hosts whose every address is public. The connection goes to the address that was checked, so a second DNS answer cannot change it.
- No redirects, JSON only, at most 5 KB and 5 seconds.
- 120 fetches a minute and 16 at once, with lower limits per origin. A document is kept for an hour.

### Consent

- The page is shown on every request, whatever the app sends, also when the app is already connected.
- Nothing is ticked the first time, and write is not available above the person's role. The server checks the choices again when they are saved.
- The request is signed by Confetti and expires after 10 minutes. A changed or expired one is refused.
- An answer is only accepted from Confetti's own origin, and the page cannot be shown in a frame.
- Denying sends `access_denied` to the app and changes nothing.
- Agents have no session, so they cannot reach the consent page or answer it.

### Revoking

- **Account → Connected apps** lists a person's own connections: the app's name and host, its projects, what it can do in them now, whether it may create projects, and when it was last used. The list and the revoke need a browser session, so neither an app nor an API token can use them.
- Revoking deletes the connection together with its refresh tokens. The next call and the next refresh are refused.
- An access token is valid for an hour and cannot be deleted, because Confetti does not store it. It is refused without a connection, and also when it is older than the connection, so connecting the app again does not bring it back.
- Connections stay listed and can be revoked when OAuth is turned off.

### Tokens

- `/mcp` checks the signature, issuer, audience and expiry, and then looks up the person's choices.
- The REST API refuses OAuth tokens. A tool call reaches its REST route inside the same process with a random key that works once and is never sent to the app. A made-up key is refused.
- Refresh tokens are stored hashed.
- The endpoints of the OAuth library that Confetti does not use are closed, including those that manage clients and resources.

### Known limits

- A program on the person's own computer can pretend to be Claude Code, because an address on `localhost` proves nothing about who is listening. The consent page shows the redirect address and always asks.
