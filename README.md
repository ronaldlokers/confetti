# Confetti

**Bring order to the party.**

Confetti is a simple project-management application with ordered backlogs, focused boards, stable card keys, and an API for people and AI tools.

See [the project decisions](docs/project-decisions.md) for the product scope and architecture and [the roadmap](docs/roadmap.md) for the planned delivery phases.

## Setup

Install the pinned Node.js and pnpm versions with [mise](https://mise.jdx.dev/), then install dependencies:

```sh
mise install
pnpm install
```

Start the development server:

```sh
pnpm dev
```

## Container image

Each release is published to `ghcr.io/ronaldlokers/confetti` for linux/amd64 and linux/arm64. Releases follow [semantic versioning](https://semver.org/): a tag `v1.2.3` publishes the image tags `1.2.3`, `1.2` and `latest`. Pin `1.2` to receive fixes without new features, or `1.2.3` to upgrade only by hand. Release notes on GitHub list the changes and any upgrade steps. The running version appears at the bottom of the account menu.

The image contains no database. Point it at any PostgreSQL server it can reach:

```sh
docker run -p 3000:3000 \
  -e NUXT_DATABASE_URL=postgres://confetti:secret@db.example.com:5432/confetti \
  -e BETTER_AUTH_SECRET=replace-with-at-least-32-random-characters \
  -e BETTER_AUTH_URL=https://confetti.example.com \
  ghcr.io/ronaldlokers/confetti:1.2
```

Inside a container, `localhost` is the container itself. To reach PostgreSQL on the Docker host, use `host.docker.internal` (add `--add-host=host.docker.internal:host-gateway` on Linux). For TLS, add `?sslmode=require` to the URL.

### Configuration

All settings are environment variables; the image holds no secrets.

| Variable | |
| --- | --- |
| `NUXT_DATABASE_URL` | Required. A `postgres://` URL. |
| `BETTER_AUTH_SECRET` | Required. At least 32 random characters. |
| `BETTER_AUTH_URL` | Required in production. The public `http(s)://` URL people open. |
| `CONFETTI_MIGRATE_ON_START` | `true` (default) or `false`. |

Confetti checks these at startup and exits with a message naming each missing or invalid variable.

### Migrations

By default every start applies pending database migrations before it handles a request. A PostgreSQL advisory lock makes copies that start together (Kubernetes replicas, a rolling update) run each migration once. If a migration fails, Confetti exits instead of serving a half-migrated database.

To migrate as a separate step, set `CONFETTI_MIGRATE_ON_START=false` and run this once per upgrade, for example as a Kubernetes Job or init container, with the same environment:

```sh
node .output/server/index.mjs --migrate
```

### Health

`GET /api/health` returns `200` when Confetti can reach its database and `503` when it cannot. It needs no login and reveals no details, so Compose healthchecks and Kubernetes readiness and liveness probes can use it. The image has a matching `HEALTHCHECK`. On `SIGTERM` Confetti finishes running requests and closes its database connections before it exits.

## API authentication

Routes under `/api/v1/` accept a browser session or an `Authorization: Bearer <personal-access-token>` header. The header takes precedence over cookies. Invalid, expired, revoked or query-string credentials return `401`.

Read and write permissions are independent per project. The project list includes only readable projects. Access to an owned project outside a token’s scope returns `403`. Projects belonging to other owners return `404`. Creating a project requires a session.

Manage personal access tokens under **Account → API tokens**. Creating, listing and revoking tokens requires a browser session. Choose read and write permissions per project and copy the secret when it appears. It cannot be recovered. Tokens expire after 90 days by default. A custom date can extend beyond one year. Revocation takes effect on the next request.

See [API errors](docs/api-errors.md) for the JSON response format and stable error codes.

## Checks

```sh
pnpm lint
pnpm typecheck
pnpm build
```

## Browser tests

`pnpm test:e2e` drives a real browser. Open every page with `openPage()` and reload with `reloadPage()`, both from `test/helpers/page.ts` (ESLint rejects `createPage`, `page.reload()` and `page.keyboard.type()` in specs). `openPage` waits for hydration and for the app's API requests to finish, so a test never acts before its data has arrived. A navigation or `reloadPage` first waits for pending saves, so a reload never cuts off an optimistic save.

Every API response is delayed by `E2E_API_DELAY` ms (default 300 for the e2e project, `0` turns it off), so a fast machine behaves like a loaded CI runner and timing races fail locally instead of once in a while on CI. Fix a failing test at its cause: wait for the save or the data through the helper. Do not add retries or longer timeouts.
