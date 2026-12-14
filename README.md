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

Start the development database and the development server. `compose.dev.yaml` runs only PostgreSQL on `127.0.0.1:5432`; `compose.yaml` is the production setup below.

```sh
docker compose -f compose.dev.yaml up -d
pnpm dev
```

## Install with Docker Compose

Docker Compose is the supported way to run Confetti on your own server. `compose.yaml` runs the published image and PostgreSQL 18; nothing is built locally.

1. Download `compose.yaml` and `.env.example` from this repository into an empty directory and copy `.env.example` to `.env`.
2. In `.env`, set `CONFETTI_URL` to the address people open, `CONFETTI_AUTH_SECRET` to the output of `openssl rand -base64 32`, `POSTGRES_PASSWORD` to a long random password, and `CONFETTI_VERSION` to the release to run. Every variable has a comment. Keep `.env` private.
3. Start it:

   ```sh
   docker compose up -d
   ```

The database starts first; Confetti waits until it is healthy, applies its migrations and reports healthy itself (`docker compose ps`). Open the address and register the first account.

### Upgrade

Change `CONFETTI_VERSION` in `.env` and run `docker compose up -d`. The new version migrates the database on start. Read the release notes first; back up before a major version.

### Back up and restore

The database lives in the `db-data` volume. Back it up while Confetti runs:

```sh
docker compose exec -T db pg_dump -U confetti -Fc confetti > confetti.dump
```

Restore a backup into the running database, with Confetti stopped:

```sh
docker compose stop app
docker compose exec -T db pg_restore -U confetti -d confetti --clean --if-exists < confetti.dump
docker compose start app
```

### Behind a reverse proxy with HTTPS

By default Confetti listens on `127.0.0.1:3000` only, for a reverse proxy on the same server that terminates HTTPS. With [Caddy](https://caddyserver.com/), which gets certificates by itself:

```
confetti.example.com {
	reverse_proxy 127.0.0.1:3000
}
```

Set `CONFETTI_URL=https://confetti.example.com`. To reach Confetti from other machines without a proxy, set `CONFETTI_PORT=3000`.

### Use an existing PostgreSQL server

The bundled database is optional. In `.env`, remove the `COMPOSE_PROFILES`, `POSTGRES_PASSWORD` and `CONFETTI_DATABASE_URL` lines, set `CONFETTI_DATABASE_URL` to your server and run `docker compose up -d`. Only the app starts. A PostgreSQL server on the Docker host is reachable as `host.docker.internal`; it must listen on an address containers can reach, not only `localhost`.

```sh
CONFETTI_DATABASE_URL=postgres://confetti:secret@db.example.com:5432/confetti?sslmode=require
```

## Container image

Each release is published to `ghcr.io/ronaldlokers/confetti` for linux/amd64 and linux/arm64. Releases follow [semantic versioning](https://semver.org/): a tag `v1.2.3` publishes the image tags `1.2.3`, `1.2` and `latest`. Pin `1.2` to receive fixes without new features, or `1.2.3` to upgrade only by hand. Release notes on GitHub list the changes and any upgrade steps. The running version appears at the bottom of the account menu.

The image contains no database. Without Compose, point it at any PostgreSQL server it can reach:

```sh
docker run -p 3000:3000 \
  -e CONFETTI_DATABASE_URL=postgres://confetti:secret@db.example.com:5432/confetti \
  -e CONFETTI_AUTH_SECRET=replace-with-at-least-32-random-characters \
  -e CONFETTI_URL=https://confetti.example.com \
  ghcr.io/ronaldlokers/confetti:1.2
```

Inside a container, `localhost` is the container itself. To reach PostgreSQL on the Docker host, use `host.docker.internal` (add `--add-host=host.docker.internal:host-gateway` on Linux). For TLS, add `?sslmode=require` to the URL.

### Configuration

All settings are environment variables; the image holds no secrets.

| Variable | |
| --- | --- |
| `CONFETTI_DATABASE_URL` | Required. A `postgres://` URL. |
| `CONFETTI_AUTH_SECRET` | Required. At least 32 random characters. |
| `CONFETTI_URL` | Required in production. The public `http(s)://` URL people open. |
| `CONFETTI_MIGRATE_ON_START` | `true` (default) or `false`. |

Confetti checks these at startup and exits with a message naming each missing or invalid variable.

### Migrations

By default every start applies pending database migrations before it handles a request. A PostgreSQL advisory lock makes copies that start together (Kubernetes replicas, a rolling update) run each migration once. If a migration fails, Confetti exits instead of serving a half-migrated database.

To migrate as a separate step, set `CONFETTI_MIGRATE_ON_START=false` and run this once per upgrade, for example as a Kubernetes Job or init container, with the same environment:

```sh
node .output/server/index.mjs --migrate
```

#### Duplicate project prefixes

A project prefix is unique in the whole installation, so a card key such as `CF-42` names one card. Earlier versions allowed one prefix per owner. If two projects share a prefix, the upgrade stops before changing anything and its error lists them as `PREFIX: project id (name), …`. Give all but one of them a new prefix of two to four capitals or digits, starting with a capital, then start Confetti again. With the bundled database:

```sh
docker compose exec db psql -U confetti -d confetti \
  -c "UPDATE project SET prefix = 'NEW' WHERE id = 'PROJECT-ID'"
```

Use `psql` with your own connection details for another PostgreSQL server. The project's cards take the new prefix in their keys, so links with the old key stop working.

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
