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
