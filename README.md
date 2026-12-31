# Confetti

**Bring order to the party.**

Confetti is an open source project-management application for small teams and solo developers who want an ordered backlog and a clear board without turning project management into a job of its own. It runs on your own server with one container and PostgreSQL, and everything you can do in the browser you can also do through its REST API, so scripts and AI agents can work on the same cards as you.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/backlog-dark.png">
  <img alt="The backlog of a project, filtered by two labels, with an active sprint, sections and cards with stable keys" src="docs/screenshots/backlog-light.png">
</picture>

## Features

- **Projects with stable card keys.** Every project has a prefix, and its cards get keys such as `CF-42` that never change or get reused.
- **An ordered backlog.** Cards sit in sections you add, rename and reorder, starting with Inbox, Refined and Ready. Drag them or move them with the keyboard, and search as you type.
- **Kanban or sprints.** Let one section feed the board, or plan sprints, start one at a time and choose where unfinished work goes when a sprint completes.
- **A focused board.** One column per project status, for the cards that are in play right now.
- **Your own statuses.** Add, rename, reorder and delete statuses under project settings, each in the To Do, In Progress or Done category. Activity and timelines show your status names.
- **Cards that hold the work.** Markdown descriptions, ordered tasks, epics that group issues, and a timeline that shows comments and activity together, newest first. Edit or delete your comments and react with emoji.
- **Planning details.** Mark an issue as a story or a bug, set a priority, a due date with an overdue flag, and a point estimate. Backlog sections sum their estimates.
- **Attachments.** Add files of any type, up to 10 MB each, to issues, tasks and epics. Viewers can download them; Owners and Members can also upload and delete. They are stored in PostgreSQL, so a database backup covers them.
- **Custom fields.** Add text, number, URL, currency, date, checkbox, single-select and range (of dates, numbers or amounts) fields to a project, fill them in on issues, and choose which show on board cards. Changes appear in the timeline.
- **A table view.** See a project's issues with their custom fields as columns, edit values in place, and filter the table, backlog and board by them.
- **Reminders and Today.** Set a reminder on an issue, once, repeating or relative to a date field, then complete or snooze it. The Today page lists the reminders on the cards assigned to you, and on cards you created that nobody is assigned to, across all your projects.
- **Card links.** Mark that a card blocks, duplicates or relates to another, also across your projects. An unfinished blocker keeps a card from starting.
- **Editor shortcuts.** Type `#` in a description or comment to link an issue or epic. Type `:` followed by a name to find an emoji.
- **Archiving.** Archive an issue with its tasks, an epic without moving its issues, or a project with no active sprint. Choose **Undo** within six seconds or restore it later from the backlog’s **Archived** filter or **Show archived** on the epics or projects page.
- **Labels, filters and sorting.** Colour-coded project labels on the card page and the board. Filter the backlog and the board by label, assignee and issue kind, and the backlog by epic and status; sort the backlog by key, status or most recently updated. Filters and sort live in the URL, so a view can be bookmarked or shared.
- **Keyboard first.** Shortcuts for the common actions, visible focus everywhere, and a choice of light and dark themes that meet WCAG 2.2 AA contrast, with red-green and blue-yellow colour-blind friendly ones.
- **GitHub.** Connect repositories to a project and pull requests that name a card are linked to it, with their state, checks and review. The project can move cards when a pull request opens or merges. See [GitHub](docs/github.md).
- **Shared projects.** Add people to a project as Owner, Member or Viewer, or share an invite link that expires and can be revoked. Projects you share with someone are grouped on the projects page.
- **Assignees and watchers.** Assign a card to one or more people and filter the backlog and the board by assignee. Watch a card to follow it; its author, assignees and commenters do so automatically.
- **Mentions and notifications.** Type `@` in a description or comment to mention someone. A bell and an inbox show mentions, assignments and changes on the cards you watch.
- **Live updates.** The backlog, the board and an open card show what others change, without a reload.
- **AI agents as members.** Give a script or AI agent its own name, role and API token in one project. The history shows what it did.
- **A REST API.** Personal access tokens scoped to read or write per project, never above the role of the person or agent they belong to, with stable JSON errors.
- **An MCP server for AI tools.** Claude Code, Codex, Cursor and other MCP clients read and change your projects and cards. Sign in from the app and choose what it may access per project, or use the same tokens as the API. See [MCP server](docs/mcp.md).
- **Your own sign-in.** Email and password, or your identity provider through OpenID Connect. Registration can be closed once your team has joined; an invite link still lets its person register.
- **Administrators.** See who has an account, hand out the administrator role and set up integrations for the whole installation. See [Administrators](#administrators).
- **Easy to run.** One image for amd64 and arm64, migrations on start, a health endpoint, and backups with the standard PostgreSQL tools.

Confetti is young: it covers a team's projects, with fixed roles and no email. See [Known limitations](#known-limitations) for what it does not do yet, and [the roadmap](docs/roadmap.md) and [the project decisions](docs/project-decisions.md) for what is planned.

<table>
  <tr>
    <td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/board-dark.png"><img alt="The board with To Do, In Progress and Done columns, with labels, a custom field, estimates and assignees on the cards" src="docs/screenshots/board-light.png"></picture></td>
    <td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/card-dark.png"><img alt="A card with its description, attached files, assignees and custom field values" src="docs/screenshots/card-light.png"></picture></td>
  </tr>
  <tr>
    <td colspan="2"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/table-dark.png"><img alt="The table view of a project, listing its issues with status, section, priority, estimate and custom fields" src="docs/screenshots/table-light.png"></picture></td>
  </tr>
</table>

The screenshots follow your GitHub theme: switch between light and dark to see both.

## Known limitations

See the [roadmap](docs/roadmap.md) for planned improvements.

- **GitHub only.** There are no connectors for other services yet. GitHub needs a public `https://` address to reach Confetti, and only pull requests are linked, not commits or issues.
- **Fixed project roles.** Owner, Member and Viewer are the only roles. There are no groups or per-project permission settings.
- **No email.** Mentions, assignments and changes on watched cards show up under the bell and in the inbox, so people find out they were added to a project when they open Confetti. Only due reminders reach a browser or phone outside Confetti, as push notifications.
- **No password reset or change.** Confetti sends no email. Someone who forgets their password cannot reset it, and a signed-in person cannot change it; sign in with OpenID Connect if your team needs recovery through its identity provider.
- **Little administration.** An [administrator](#administrators) can see who has an account and hand out the role. There is no way to add, deactivate or remove an account from the web UI, and registration is opened or closed through `CONFETTI_ALLOW_REGISTRATION`.
- **Deleting is permanent.** Only archiving offers Undo. Recovering a deleted issue or epic requires a [backup](#back-up-and-restore). Projects cannot be deleted.
- **Some pages do not update live.** The backlog, the board and an open card follow changes by others as they happen. Epics, the overview, past sprints and settings show them when you open the page again.
- **Large backlogs load at once.** The backlog is not paginated, so a project with thousands of cards loads slowly.
- **Text-only descriptions.** Markdown descriptions cannot hold images.
- **No export.** Back up the database to keep your data.

## Share a project

A project starts private to the person who created it. Its Owners can add people, share a link and add agents under **Project settings**; everyone in the project sees it on their projects page, grouped under the people who shared it.

| Role | Can |
| --- | --- |
| Viewer | Read everything in the project: cards, backlog, board, members and history. |
| Member | Everything a Viewer can, and create, edit, move and delete cards; manage sprints, sections and labels; comment. |
| Owner | Everything a Member can, and manage project settings, members, invite links and agents, and archive the project. |

A project can have several Owners and always keeps at least one: the last Owner cannot leave, be removed or get a lower role. Anyone can leave a project themselves; an Owner can change or remove other people. Access ends with the next request, also through API tokens. A person's cards and history stay under their name.

- **Members.** Under **Members**, an Owner searches for a person by name or email address. The search suggests people the Owner already shares a project with; anyone else is found only by their full email address, so nobody can look up strangers. Only Owners see email addresses.
- **Invite links.** Under **Invite links**, an Owner creates a link for the Member or Viewer role (never Owner) that works for 1, 7 or 30 days and for 1 to 1000 people. Anyone who opens it signs in or registers and joins. A valid link allows registration even when `CONFETTI_ALLOW_REGISTRATION` is `false`. Revoke a link at any time; the list keeps ended links for 30 days.
- **Agents.** Under **Agents**, an Owner adds a script or AI agent with a name, the Member or Viewer role and a token that works for 30, 90 or 365 days (default 365). The token is shown once; regenerate it to replace it. An agent cannot sign in to the web UI, appears under its own name in the history, and its token follows its role like every other token.

All of this is also available over the REST API, from a browser session only: an API token can never manage members, invite links or agents, whatever its scope.

| Method | Path | Result |
| --- | --- | --- |
| GET | `/api/v1/projects/{id}/members` | The people in the project, Owners first, with their role |
| GET | `/api/v1/projects/{id}/people?q=` | Find a person to add: part of a name or email address, or a full email address |
| GET | `/api/v1/projects/{id}/mentionable` | Everyone a description or comment can mention: people and agents, with their role |
| POST | `/api/v1/projects/{id}/members` | Send `{"userId":"…","role":"member"}` to add a person. Returns 201 |
| PATCH | `/api/v1/projects/{id}/members/{userId}` | Send `{"role":"viewer"}` to change a role |
| DELETE | `/api/v1/projects/{id}/members/{userId}` | Remove a person, or leave the project yourself. Returns 204 |
| GET, POST | `/api/v1/projects/{id}/invites` | List links, or send `{"role":"member","expiresInDays":7,"maxUses":1}` to create one. Returns 201 |
| DELETE | `/api/v1/projects/{id}/invites/{inviteId}` | Revoke a link. Returns 204 |
| GET | `/api/v1/invites/{secret}` | Public: what the link offers. It names the project only while the link works |
| POST | `/api/v1/invites/{secret}/join` | Join the project as the signed-in person |
| GET, POST | `/api/v1/projects/{id}/agents` | List agents, or send `{"name":"Reviewer","role":"member","expiresInDays":365}` to add one. The response includes the token secret once |
| PATCH, DELETE | `/api/v1/projects/{id}/agents/{agentId}` | Change an agent's role, or remove it |
| POST | `/api/v1/projects/{id}/agents/{agentId}/token` | Send `{"expiresInDays":90}` to replace the agent's token |

Removing or lowering the last Owner returns 409. A role that does not allow an action returns 403; a project the person is not in returns 404.

## Quickstart

To run Confetti for yourself or your team, install it with Docker Compose (next section). To run it from source, for example to try a change, you need [mise](https://mise.jdx.dev/) and Docker:

```sh
git clone https://github.com/ronaldlokers/confetti.git
cd confetti
mise install                                  # the pinned Node.js and pnpm
pnpm install
docker compose -f compose.dev.yaml up -d      # PostgreSQL on 127.0.0.1:5432
cat > .env <<EOF
CONFETTI_DATABASE_URL=postgres://confetti:confetti@localhost:5432/confetti
CONFETTI_AUTH_SECRET=$(openssl rand -base64 32)
EOF
pnpm dev
```

Open http://localhost:3000, register an account and create your first project. The server migrates the database when it starts. See [Development](#development) for the tests and how the code is organised.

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

By default anyone who can open Confetti can create an account. Once your own account exists, set `CONFETTI_ALLOW_REGISTRATION=false` and restart: the server then refuses new accounts through every sign-in method, including a first OpenID Connect sign-in, while existing people still log in. The one exception is a working [invite link](#share-a-project): the person who opens it can register to join that project. The register page says registration is closed, and the login page no longer links to it. On an empty installation the first account can still be created, so you can set it before the first start. To add someone later, turn registration on for as long as they need to register.

### Administrators

An administrator manages settings that apply to the whole installation. Under **Administration** in the account menu they see everyone with an account and give or remove the role; the last administrator cannot lose it. Under **Appearance** they choose the default light and dark theme, used on the sign-in pages and by everyone who has not picked their own. The role opens nobody's projects, and API tokens and connected apps can never use it.

The first account of a new installation becomes administrator. On an existing installation nobody is promoted by itself. Make an account administrator with:

```sh
docker compose run --rm app node .output/server/index.mjs --make-admin you@example.com
```

### Upgrade

For v1.12.0, set `CONFETTI_VERSION=1.12.0`. The upgrade from v1.11.0 adds push notifications for reminders, a project table view with custom field filters, range fields and file attachments. It requires no new configuration, and its migrations add tables and columns and widen the custom field checks. Browsers only allow push notifications when Confetti is served over `https://`, and Confetti needs outgoing HTTPS access to the browser's push service. Attachments are up to 10 MB and stored in PostgreSQL, so backups grow with them; behind nginx, set `client_max_body_size 11m;` (see [Behind a reverse proxy](#behind-a-reverse-proxy-with-https)).

For v1.10.0, set `CONFETTI_VERSION=1.10.0`. The upgrade from v1.9.0 adds colour themes: everyone can pick a light and a dark theme on their account, and an [administrator](#administrators) chooses the default ones. It requires no new configuration, and its migrations only add a table and columns. Confetti Light and Confetti Dark stay the default.

For v1.9.0, set `CONFETTI_VERSION=1.9.0`. The upgrade from v1.8.0 adds [administrators](#administrators) and the [GitHub connector](docs/github.md). It requires no new configuration, and its migrations only add tables and columns. Nobody becomes administrator by itself: [make an account administrator](#administrators) to set up GitHub. GitHub has to reach Confetti on a public `https://` address, and Confetti needs outgoing HTTPS access to GitHub. Existing tokens and connected apps get the new [MCP tools](docs/mcp.md#tools) for pull requests and repositories, within the role of their person or agent.

For v1.8.0, set `CONFETTI_VERSION=1.8.0`. The upgrade from v1.7.2 redesigns the interface: a top bar with a slim rail replaces the sidebar, phones get a bottom bar, and the colour theme is new. It requires no new configuration and no migration, and the API and MCP tools are unchanged.

For v1.7.2, set `CONFETTI_VERSION=1.7.2`. The upgrade from v1.7.1 adds [MCP tools](docs/mcp.md#tools) to create and rename projects, read estimate totals, and read and mark notifications. It requires no new configuration, and its migration only adds two columns. Existing tokens and connected apps can now read your notifications in the projects they may read, and mark them read in the projects they may write. They cannot create projects: that is a new permission, off by default. To allow it, create a new token or connect the app again, and tick **Create new projects**.

The upgrade from v1.7.0 to v1.7.1 adds [MCP tools](docs/mcp.md#tools) for sprints, board and project setup, watching, reactions, archiving cards and deleting comments, and makes creating a section, status, label or custom field safe to retry. It requires no new configuration and no migration. Apps and tokens with write permission get the new tools, within the role of their person or agent.

The upgrade from v1.6.0 to v1.7.0 adds an [MCP server](docs/mcp.md) for AI tools at `/mcp`, an API reference at `/docs/api` and safe retries for create requests. It requires no new configuration, and existing API tokens keep working. AI tools can sign in with OAuth when `CONFETTI_URL` is an `https://` address. For that, a reverse proxy has to pass `/mcp`, `/api/auth/` and `/.well-known/` to Confetti, and Confetti needs outgoing HTTPS access to the internet to check the app that signs in (see [Signing in to MCP](docs/mcp-oauth.md)). Without it, AI tools can still connect with an API token.

The upgrade from v1.5.0 to v1.6.0 adds assignees, watchers, mentions, notifications and live updates. It requires no new configuration. Notifications start with changes made after the upgrade. Open pages now keep one connection to `/api/v1/live`; if Confetti runs behind a reverse proxy, check that it allows this (see [Behind a reverse proxy with HTTPS](#behind-a-reverse-proxy-with-https)). Live updates use PostgreSQL's `LISTEN`, so `CONFETTI_DATABASE_URL` has to reach the server directly or through a pooler in session mode.

The upgrade from v1.4.0 to v1.5.0 adds project members, roles, invite links and agents. Every existing project keeps its creator as its Owner and stays private until they share it. It requires no new configuration. Invite links are stored encrypted with a key derived from `CONFETTI_AUTH_SECRET`, so keep that value when you upgrade, move or restore an installation.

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

Sign-in and registration are rate limited per visitor address. The proxy has to add the visitor's address to the `X-Forwarded-For` header, which Caddy and Traefik do by themselves; with nginx, set `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`. Confetti reads that header from the right and skips proxies it trusts, so what a visitor puts in it themselves does not count. It trusts loopback and private addresses, so a proxy on the same server or Docker network needs no setting. If requests also pass a proxy with a public address, such as Cloudflare in front of your own proxy, list its addresses or CIDR ranges in `CONFETTI_TRUSTED_PROXIES`, separated by commas ([Cloudflare's ranges](https://www.cloudflare.com/ips/)); otherwise everyone behind the same address of that proxy shares one limit. Your own proxy also has to keep the header it receives from that public proxy: in Traefik, list the same ranges in the entry point's `forwardedHeaders.trustedIPs`. A `cloudflared` tunnel on a private address needs no setting.

Because private addresses are trusted, someone on your local network can choose which limit they count towards by sending the header themselves.

Attachments are up to 10 MB, so the proxy has to accept request bodies of that size. Caddy and Traefik do by default; nginx stops at 1 MB unless you set `client_max_body_size 11m;`.

Open pages keep one connection to `/api/v1/live` to hear about changes. Confetti tells the proxy not to buffer it (`X-Accel-Buffering: no`, which nginx follows) and sends something every 25 seconds, so a proxy timeout has to be longer than that. Pages reconnect by themselves when the connection is lost.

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
| `CONFETTI_URL` | Required in production. The public `http(s)://` URL people open. AI tools can only [sign in with OAuth](docs/mcp-oauth.md) when it is `https://`. |
| `CONFETTI_MIGRATE_ON_START` | `true` (default) or `false`. |
| `CONFETTI_ALLOW_REGISTRATION` | `true` (default) or `false`: whether new people can create an account. See "Close registration". |
| `CONFETTI_OIDC_ISSUER` | Optional. The `http(s)://` issuer URL of an OpenID Connect provider. Set together with the next two. |
| `CONFETTI_OIDC_CLIENT_ID` | The client ID Confetti has at the provider. |
| `CONFETTI_OIDC_CLIENT_SECRET` | The client secret. It stays on the server. |
| `CONFETTI_OIDC_NAME` | Optional. The provider's name on the login button; default `single sign-on`. |
| `CONFETTI_TRUSTED_PROXIES` | Optional. Addresses or CIDR ranges of reverse proxies with a public address, separated by commas. See [Behind a reverse proxy](#behind-a-reverse-proxy-with-https). |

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

`GET /api/health` returns `200` when Confetti can reach its database and `503` when it cannot. It needs no login and reveals no details, so Compose healthchecks and Kubernetes readiness and liveness probes can use it. The image has a matching `HEALTHCHECK`. On `SIGTERM` Confetti finishes running requests, ends live connections and closes its database connections before it exits.

## API authentication

Routes under `/api/v1/` accept a browser session or an `Authorization: Bearer <personal-access-token>` header. The header takes precedence over cookies. Invalid, expired, revoked or query-string credentials return `401`.

Read and write permissions are independent per project, and a token never does more than the person or agent it belongs to: a Viewer's token only reads, even with write permission, and a token stops working in a project as soon as its person leaves it. The project list includes only readable projects. Access to a project outside a token’s scope, or an action the role does not allow, returns `403`. Projects the person is not a member of return `404`. Creating a project with a token requires the separate **Create new projects** permission, which an agent's token never has. The token gets read and write access to the project it creates. Managing members, invite links, agents and tokens (see [Share a project](#share-a-project)) requires a session.

Manage personal access tokens under **Account → API tokens**. Creating, listing and revoking tokens requires a browser session. Choose read and write permissions per project, and whether the token may create projects, and copy the secret when it appears. It cannot be recovered. Tokens expire after 90 days by default. A custom date can extend beyond one year. Revocation takes effect on the next request.

[`GET /api/v1/openapi.json`](http://localhost:3000/api/v1/openapi.json) returns an OpenAPI 3.1 document of the whole API, with the parameters, bodies and errors of each endpoint, and the token scope it needs or that it only accepts a browser session. It needs no login, so API clients and AI tools can load it by URL from your own instance.

Read the same document as a searchable API reference at [`/docs/api`](http://localhost:3000/docs/api) on your instance, without logging in. You can send requests from it with your own token. They go straight to your instance, and the page loads nothing from other hosts.

See [API errors](docs/api-errors.md) for the JSON response format and stable error codes.

### Connect an AI tool

Confetti has an [MCP server](docs/mcp.md) at `/mcp`. Apps that support it can [sign in](docs/mcp.md#sign-in) without a token. For any other client, create a token under **Account → API tokens**, or add an agent under **Project settings → Agents**. The dialog that shows the new token also shows the setup below, with your own address and token filled in. Keep the token out of files you commit.

#### Claude Code

Run this in a terminal:

```bash
claude mcp add --transport http confetti \
  https://confetti.example.com/mcp \
  --header "Authorization: Bearer <token>"
```

#### Codex

Set the token in the terminal you start Codex from:

```bash
export CONFETTI_TOKEN="<token>"
```

Add this to `~/.codex/config.toml`:

```toml
[mcp_servers.confetti]
url = "https://confetti.example.com/mcp"
bearer_token_env_var = "CONFETTI_TOKEN"
```

#### Cursor

Add this to `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "confetti": {
      "url": "https://confetti.example.com/mcp",
      "headers": {
        "Authorization": "Bearer <token>"
      }
    }
  }
}
```

### Create an issue

`POST /api/v1/projects/{id}/cards` creates a complete issue in one request. Only `title` is required:

```json
{
  "title": "Fix the login redirect",
  "description": "Steps to reproduce…",
  "backlogSection": "ready",
  "issueKind": "bug",
  "priority": "high",
  "estimate": 2,
  "status": "In Progress",
  "labelIds": ["…"]
}
```

`status` takes a status name of the project in any case, or a category: `todo`, `in_progress` or `done`. Without it the issue starts in the first To Do status. `labelIds` takes the IDs that `GET /api/v1/projects/{id}/labels` lists. The response is the new card with its `labels` and `assignees`. An unknown status, an archived label or a label of another project returns 422, and nothing is created.

### Retry safely

A response can get lost after Confetti has done the work. Send an `Idempotency-Key` header with a new unique value, such as a UUID, when creating a card, epic, task, comment, section, status, label or custom field, and send the same key again when you retry:

```bash
curl https://confetti.example.com/api/v1/projects/{id}/cards \
  -H "Authorization: Bearer $CONFETTI_TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: 0b7f3c1e-5d0a-4c8e-9a51-2f6f1f0c7d11" \
  -d '{"title":"Fix the login redirect"}'
```

- The same key with the same request returns the first response and creates nothing, even if the item has since changed or been deleted. Requests sent at the same time also create one item.
- The same key with another body or path returns 409.
- A refused request does not use up its key, so you can correct it and send it again.
- Keys belong to the person or agent, not to one token, and expire after 24 hours. Confetti keeps the response until then.

A key has 1 to 255 ASCII characters without spaces. Requests without the header work as before.

### Card links

Open an issue or task and choose **Link a card**. Pick **Blocks**, **Duplicates**, or **Relates to** and search by key or title. Both cards show the relationship and its history. Remove a link from either side. Multiple kinds can connect the same pair.

An unfinished, unarchived blocker prevents moving a card into a status in the In Progress or Done category. You can still move it back to a To Do status. Adding or reopening a blocker leaves existing statuses alone. Tasks only block their parent if explicitly linked. Duplicate and related links have no effect on status.

| Method | Path | Result |
| --- | --- | --- |
| GET | `/api/v1/cards/CF-1/links` | Each link's ID, relationship and linked card key, type, title, status and archive flag |
| POST | `/api/v1/cards/CF-1/links` | Send `{"kind":"blocks","target":"CF-2"}` to create a link. Returns 201 and `{"id":"…"}` |
| DELETE | `/api/v1/cards/CF-2/links/{linkId}` | Removes the link and returns its ID |

Use `blocks`, `duplicates` or `relates_to` when creating a link. The other end shows `blocked_by`, `duplicated_by` or `relates_to`. Card detail, board and backlog responses include a `blockers` array with each blocker's key and an `active` flag.

Links can join cards in any of your projects; the link list then also names the other card's project. A token sees a linked card, blocker or link activity from another project only if it can read that project. Self-links return 422. A new link to a card in an archived project returns 409. Repeating a link, creating a blocking cycle or attempting a restricted transition returns 409. Archived cards retain their links and cannot be selected as new targets. Deleting a card removes its links.

### Assignees and watchers

Owners and Members of a project can be assigned to its issues, tasks and epics. Everyone in the project can watch a card.

| Method | Path | Result |
| --- | --- | --- |
| GET | `/api/v1/projects/{id}/assignees` | The people and agents a card can be assigned to |
| PATCH | `/api/v1/cards/CF-1` | Send `{"assigneeIds":["…"]}` with the full list of user IDs; `[]` clears it. Creating an issue accepts `assigneeIds` too |
| PUT, DELETE | `/api/v1/cards/CF-1/watch` | Watch the card, or stop watching it, as the person or agent the token belongs to |

Card responses carry `assignees`, and the card detail also `watchers`, each with a `reason`: `author`, `assignee`, `commented` or `watching`. Filter the backlog and board lists with `?assignee=`, repeatable, set to a user ID, `me` or `unassigned`. Assigning a Viewer or someone outside the project returns 422.

### Custom field values

Issues hold values for their project's custom fields. Send `customFields` to `PATCH /api/v1/cards/CF-1`, keyed by field ID: a value sets the field and `null` clears it. Several fields change in one request, all or none.

| Type | Value |
| --- | --- |
| `text` | Up to 500 characters, trimmed; blank text clears the field |
| `number` | A JSON number |
| `url` | An absolute `http` or `https` URL, up to 2048 characters |
| `currency` | A decimal string such as `"4250.50"`, with at most the currency's decimals |
| `date` | `YYYY-MM-DD` |
| `checkbox` | `true` or `false` |
| `range` | `{"from": …, "to": …}`, both of the field's `rangeOf` type (`date`, `number` or `currency`). Either end may be left out or `null`; `from` cannot be greater than `to`; both empty clears the field |
| `single_select` | The ID of one of the field's options |

The issue detail lists its values under `customFields`, each with the field's ID, name, type, currency, range data type, archive flag and value. Archived fields keep their values but take no writes. Unknown or archived fields, values that do not fit the field, and values on tasks or epics return 422. Each changed value is recorded in the issue's history.

## Development

### Local setup

Follow the [Quickstart](#quickstart). `compose.dev.yaml` runs only PostgreSQL on `127.0.0.1:5432`, with a `confetti` database for `pnpm dev` and an empty `confetti_test` database that the tests connect to first; `compose.yaml` is the production setup. `pnpm dev` reads `.env`, which takes the variables under [Configuration](#configuration). Outside production `CONFETTI_URL` is optional: the server uses the address of the request. `.env.test` holds the test settings and is committed; the tests refuse to run against any database but `confetti_test`.

#### Devcontainer

`.devcontainer/` describes a development container (Ubuntu 24.04, as on CI) with its own PostgreSQL, apart from `compose.dev.yaml`: open the repository with [DevPod](https://devpod.sh/) or any tool that reads `devcontainer.json`. On creation it installs the pinned tools with mise, the dependencies and Playwright's Chromium with its system libraries, and writes a `.env` for its database if there is none. `pnpm dev` is forwarded on port 3000, and the tests run as described below. The container uses the host's Docker for the backup test, which runs PostgreSQL's client tools from the `postgres:18-alpine` image. `~/.claude` is a volume, so a Claude Code login inside the container survives a rebuild.

After changing the schema in `server/database/schema/`, run `pnpm db:generate` to write a migration to `server/database/migrations/`. The dev server applies it on its next start, the tests before they run.

### Architecture

Confetti is one Nuxt application: the Vue pages and the API server are built and deployed together.

```mermaid
flowchart LR
  browser["Browser<br/>Vue, Nuxt UI, Pinia"] -->|session cookie| api
  client["Scripts and agents"] -->|personal access token| api
  subgraph server["Nuxt server (Nitro)"]
    api["REST API<br/>server/api/v1"] --> services["Application services<br/>server/services"]
    auth["Better Auth<br/>server/api/auth"]
  end
  services -->|"Drizzle ORM, one transaction"| db[("PostgreSQL<br/>tables and domain events")]
  auth --> db
```

- **`app/`** holds the pages, components and the Pinia store. The pages reach the server only through the same `/api/v1` routes that other clients use.
- **`server/api/v1/`** holds the REST routes. Each validates its input with Zod, checks who is asking (a session or a token) and calls a service.
- **`server/services/`** holds the business rules and authorization, shared by every route, so the web UI and the API cannot drift apart.
- **`server/database/`** holds the Drizzle schema, the migrations and the migration runner. Database constraints are the last line of defence for integrity.
- **`shared/`** holds the Zod contracts and types used by both the app and the server.
- **Domain events.** Every completed business operation appends a small, typed, immutable event in the same transaction. Current state lives in ordinary tables; the events power the activity timeline and later integrations. Confetti is not event sourced.
- **Ordering.** A card has one project-wide rank, so the backlog and the board show the same order.

[The project decisions](docs/project-decisions.md) explain these choices and what was left out on purpose.

### Tests

```sh
pnpm lint
pnpm typecheck
pnpm test:unit    # services, routes and the database
pnpm test:e2e     # the app in a real browser
pnpm build
```

Both test commands connect to `confetti_test` from `compose.dev.yaml`, create migrated databases for that run only (`confetti_run_*`) and drop them afterwards. If a run is killed, the next one drops its databases. `pnpm test:unit` also needs Docker itself: the backup test runs the PostgreSQL client tools from the `postgres:18-alpine` image. `pnpm test:e2e` needs Chromium for Playwright, installed once with `pnpm exec playwright-core install chromium`; it builds the app once and shares one server between its files, so run one e2e run at a time. CI runs the same checks, and also builds the image and starts it with `compose.yaml`.

#### Database tests

Every unit test worker has its own database, so a spec never meets rows or locks of a file that runs at the same time. Take everything from `test/helpers/database.ts`; ESLint rejects a unit spec that opens a connection itself.

```ts
import { inRollbackTransaction } from '~~/test/helpers/database'

test('creates a project', async () => {
  await inRollbackTransaction(async (transaction) => {
    // Everything written through `transaction` is rolled back, so fixed prefixes such as CF are fine.
  })
})
```

- `inRollbackTransaction()` is the default: the test leaves no rows behind.
- `database` is for code that needs committed rows or several connections. Delete those rows again, because the next file on the same worker gets the same database.
- `createScratchDatabase()` gives an extra, empty database to a test that runs migrations itself. It is dropped with the run.

#### Browser tests

`pnpm test:e2e` drives a real browser. Open every page with `openPage()` and reload with `reloadPage()`, both from `test/helpers/page.ts` (ESLint rejects `createPage`, `page.reload()` and `page.keyboard.type()` in specs). `openPage` waits for hydration, for the app's API requests to finish and for the page to render the last response, so a test never acts before its data is on the page. After an action, `waitForIdle()` waits for the same. A navigation or `reloadPage` first waits for pending saves, so a reload never cuts off an optimistic save.

Every API response is delayed by `E2E_API_DELAY` ms (default 300 for the e2e project, `0` turns it off), so a fast machine behaves like a loaded CI runner and timing races fail locally instead of once in a while on CI. Fix a failing test at its cause: wait for the save or the data through the helper. Do not add retries or longer timeouts.

The browser tests share one server, and so one database per run. A spec uses `uniquePrefix()` for its projects and hands the users and projects it creates to `registerCleanup()` from `test/e2e-cleanup.ts`, which deletes them after each test, also when the test failed. Register the email address of a user as soon as it exists: the projects that the user owns are deleted with it. For an account that a whole file shares, call `deleteCreatedRows()` in `afterAll`. A run that ends with users or projects left behind fails and lists them by name.

## Contributing

Bug reports, ideas and pull requests are welcome. For anything larger than a small fix, open an issue first, so we can agree on the approach before you spend time on it; [the roadmap](docs/roadmap.md) and [the project decisions](docs/project-decisions.md) say what is planned and what was left out on purpose.

- Work on a short-lived branch from `main`, named `feat/<topic>` or `fix/<topic>`.
- Keep a pull request to one change that can be reviewed in one sitting.
- Use [conventional commit](https://www.conventionalcommits.org/) titles in lowercase and the imperative, such as `feat: reorder backlog sections` or `fix: keep focus after closing a card`. Pull requests are squash-merged, so the title becomes the commit on `main`.
- Add or update tests for the behaviour you change, and keep lint, typecheck and the tests green. CI runs them on every pull request.
- Keep the web UI usable with the keyboard alone and within WCAG 2.2 AA; `app/a11y.e2e.spec.ts` checks the main pages with axe.
- Never commit secrets or real personal data.

Releases follow [the release checklist](docs/release-checklist.md).

## License

[MIT](LICENSE)
