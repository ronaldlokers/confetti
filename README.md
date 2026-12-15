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

### Close registration

By default anyone who can open Confetti can create an account. Once your own account exists, set `CONFETTI_ALLOW_REGISTRATION=false` and restart: the server then refuses new accounts through every sign-in method, including a first OpenID Connect sign-in, while existing people still log in. The register page says registration is closed, and the login page no longer links to it. On an empty installation the first account can still be created, so you can set it before the first start. To add someone later, turn registration on for as long as they need to register.

### Upgrade

Change `CONFETTI_VERSION` in `.env` and run `docker compose up -d`. The new version migrates the database on start. Read the release notes first; back up before a major version.

### Back up and restore

Everything Confetti stores is in its PostgreSQL database: accounts, projects, cards and their history. The standard PostgreSQL tools back it up into one file. Back it up while Confetti runs:

```sh
docker compose exec -T db pg_dump -U confetti -Fc confetti > confetti-$(date +%F).dump
```

To restore, stop Confetti, load the backup and start Confetti again. The same commands work for the installation the backup came from and for a new, empty one, for example on a replacement server with `compose.yaml` and your `.env` copied over (keep the same `CONFETTI_AUTH_SECRET`). The restore replaces everything in the database and is all-or-nothing: if it fails, the database is left as it was.

```sh
docker compose stop app
docker compose up -d db
docker compose exec -T db pg_restore -U confetti -d confetti --clean --if-exists --no-owner --single-transaction < confetti-2026-01-31.dump
docker compose up -d
```

A backup from an older version restores the same way: on start, Confetti applies the migrations it is missing (see "Migrations"). A backup from a newer version than the one you run is not supported.

With your own PostgreSQL server, run `pg_dump` and `pg_restore` with the same options and `-d "$CONFETTI_DATABASE_URL"` instead of `-U confetti -d confetti`. Use client tools of the same major version as the server, or run them from the `postgres:18-alpine` image.

#### Schedule backups

Run the backup command from cron or a systemd timer on the Docker host. This crontab line, for Confetti in `/srv/confetti` with a `backups` directory next to `compose.yaml`, backs up every night at 03:00 and deletes backups older than 30 days:

```sh
0 3 * * * cd /srv/confetti && docker compose exec -T db pg_dump -U confetti -Fc confetti > backups/confetti-$(date +\%F).dump && find backups -name 'confetti-*.dump' -mtime +30 -delete
```

Keep copies somewhere other than the server, so losing the server does not lose the backups too, and restore one now and then to check it works.

Backups contain personal data: the names and email addresses of everyone with an account, password hashes, sessions and API token hashes, and everything written in projects and cards. Store them encrypted, limit who can read them, and delete old ones as your retention rules require. Someone who asked to have their account removed is still in older backups until those are deleted.

### Behind a reverse proxy with HTTPS

By default Confetti listens on `127.0.0.1:3000` only, for a reverse proxy on the same server that terminates HTTPS. With [Caddy](https://caddyserver.com/), which gets certificates by itself:

```
confetti.example.com {
	reverse_proxy 127.0.0.1:3000
}
```

Set `CONFETTI_URL=https://confetti.example.com`. To reach Confetti from other machines without a proxy, set `CONFETTI_PORT=3000`.

### Sign in with OpenID Connect

People can register and log in through your own identity provider, such as [Authentik](https://goauthentik.io/), Keycloak or Authelia, next to email and password. Set the issuer URL, client ID and client secret and restart; the login and register pages then show a "Continue with …" button. Without these variables nothing changes.

The first sign-in creates a Confetti account, unless registration is closed (see "Close registration"). Later sign-ins open the same account, also after the email address changes at the provider, because Confetti recognises people by the provider's subject identifier. If the email address already belongs to a Confetti account, sign-in stops and asks the person to log in with their password and connect the provider from the Account page: an identity provider never takes over an existing account.

#### Authentik example

These steps assume Confetti runs at `https://confetti.example.com` and Authentik at `https://authentik.example.com`.

1. In the Authentik admin interface, open **Applications → Applications** and choose **Create with provider**.
2. Name the application `Confetti` with the slug `confetti`, and choose **OAuth2/OpenID Provider** as the provider type.
3. Choose an authorization flow, for example `default-provider-authorization-implicit-consent`.
4. Set **Client type** to **Confidential**.
5. Add a redirect URI with matching mode **Strict** and exactly this URL:

   ```
   https://confetti.example.com/api/auth/callback/oidc
   ```

6. Under **Signing key**, select a certificate, for example `authentik Self-signed Certificate`. Confetti verifies ID tokens against the provider's published keys and refuses unsigned ones.
7. Copy the **Client ID** and **Client Secret**, and finish the wizard.
8. Open the provider and copy the **OpenID Configuration Issuer**, `https://authentik.example.com/application/o/confetti/`.
9. In `.env`, set:

   ```sh
   CONFETTI_OIDC_ISSUER=https://authentik.example.com/application/o/confetti/
   CONFETTI_OIDC_CLIENT_ID=<client ID>
   CONFETTI_OIDC_CLIENT_SECRET=<client secret>
   CONFETTI_OIDC_NAME=Authentik
   ```

10. Run `docker compose up -d`. The login page now offers **Continue with Authentik**.

Since version 2025.10, Authentik reports every email address as unverified (`email_verified` false) unless you change its email scope mapping. Confetti does not need a verified address to create an account, and never uses one to join an existing account, so nothing needs to change for Confetti.

If Confetti cannot reach the provider at startup, it logs the error and tries again when someone clicks the button; until the provider answers, the login page says it cannot be reached.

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
| `CONFETTI_ALLOW_REGISTRATION` | `true` (default) or `false`: whether new people can create an account. See "Close registration". |
| `CONFETTI_OIDC_ISSUER` | Optional. The `http(s)://` issuer URL of an OpenID Connect provider. Set together with the next two. |
| `CONFETTI_OIDC_CLIENT_ID` | The client ID Confetti has at the provider. |
| `CONFETTI_OIDC_CLIENT_SECRET` | The client secret. It stays on the server. |
| `CONFETTI_OIDC_NAME` | Optional. The provider's name on the login button; default `single sign-on`. |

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

`pnpm test:unit` needs the test database from `compose.dev.yaml` and Docker: the backup test runs the PostgreSQL client tools from the `postgres:18-alpine` image.

## Browser tests

`pnpm test:e2e` drives a real browser. Open every page with `openPage()` and reload with `reloadPage()`, both from `test/helpers/page.ts` (ESLint rejects `createPage`, `page.reload()` and `page.keyboard.type()` in specs). `openPage` waits for hydration and for the app's API requests to finish, so a test never acts before its data has arrived. A navigation or `reloadPage` first waits for pending saves, so a reload never cuts off an optimistic save.

Every API response is delayed by `E2E_API_DELAY` ms (default 300 for the e2e project, `0` turns it off), so a fast machine behaves like a loaded CI runner and timing races fail locally instead of once in a while on CI. Fix a failing test at its cause: wait for the save or the data through the helper. Do not add retries or longer timeouts.
