# Confetti agent guide

Confetti is a self-hosted project-management app ("Bring order to the party"). Nuxt 4, Nuxt UI, Drizzle on PostgreSQL, better-auth, Pinia, i18n. Read `docs/project-decisions.md` for the product model and `docs/roadmap.md` for what is planned.

## Commands

Tooling is pinned in `mise.toml`; use `mise exec -- <cmd>` if `node`/`pnpm` are not on the PATH.

- `pnpm dev`: dev server on :3000
- `pnpm lint`, `pnpm typecheck`
- `pnpm test:unit`, `pnpm test:e2e`, `pnpm test` (both)
- `pnpm db:generate`: new migration after a schema change

Run lint, typecheck and the affected tests yourself before calling work done. Do not run the whole suite (`pnpm test`) locally: CI runs it, and the build, on every PR. After opening the PR, watch its checks and fix what fails.

## Databases

- `confetti` is the dev DB. It holds demo data only (the owner's real data lives in production), so seeding it, screenshotting it and smoke-testing against it are fine. Write to it through the app's services or API, not raw SQL, and never wipe it without asking.
- Tests create and drop their own databases per run (`confetti_run_*`): one per unit worker, one for an e2e run. `confetti_test` (`.env.test`) is only where they connect first; it stays empty and needs no migration. Only one agent may run e2e at a time.
- Unit specs take their database from `~~/test/helpers/database`: `inRollbackTransaction()` by default, `database` for committed rows (delete them again), `createScratchDatabase()` to run migrations. Lint forbids opening a connection in a unit spec.
- `drizzle-kit migrate` loads `.env` and hits the dev DB.

## Git workflow

- Never commit to `main`. Branch from a freshly pulled main: `git switch main && git pull --ff-only && git switch -c feat/<topic>` (or `fix/<topic>`). Never stack on another open PR branch; PRs are squash-merged.
- Commit subjects: conventional commits, lowercase, imperative (`feat: ...`, `fix: ...`).
- PR title ends with the production card key: `feat: connect sign-in methods (CF-127)`. Open PRs with `gh pr create`, body passed inline (no `--body-file`/`-F`).
- Never put links to Claude (session links, `Claude-Session:` trailers) in commits or PRs. Never mention the owner's local data (dev DB contents, migrations or backfills it needs) there either.
- Never merge a PR without the owner's "go".

## Board and workflow words

The work is tracked on the production board at https://confetti.ronaldlokers.nl, project "Confetti App" (prefix CF). Change the board with the `confetti` MCP tools, never SQL.

- `listBoardCards` (active sprint), `listBacklogCards`, `getCard`, `updateCard` with `status`: a category (`todo`, `in_progress`, `done`) or a status name such as `"In Review"`. Tasks are cards too.
- If a tool is missing (production only has it after a release) or there is no `confetti` MCP server, use the REST API under `/api/v1` with the same operation, described at `/docs/api`. Do not fall back to SQL.
- API token, only for that: Proton Pass vault `Agents`, item "Confetti API token (production)", hidden custom field "API token". Read it inside the command that needs it; never print or store it.
  `token=$(pass-cli item view --vault-name Agents --item-title "Confetti API token (production)" --output json | jq -r '.item.content.content.Custom.sections[0].section_fields[0].content.Hidden')`
  In a devcontainer, set `PROTON_PASS_SESSION_DIR=/tmp/pass-agent PROTON_PASS_KEY_PROVIDER=fs` first and give `PROTON_PASS_AGENT_REASON`.
- **"next"**: branch from fresh main, set the top open card of the active sprint to `in_progress`, and pick it up. If the sprint has no open cards left, ask before completing it or starting another.
- **Review**: once the PR for the current card is open, set the card to `"In Review"`.
- **"go"**: the PR for the current card is open and the card is In Review. Wait for CI, `gh pr merge N --squash` once green (pass `--subject`/`--body` without attribution), set the card and its tasks to `done`, then stop and tell the owner to start a fresh session and say `next`. Do not start another card.
- Before building a card, ask the owner questions until you are sure what to build: scope, behaviour, edge cases, anything the card leaves open. Do not guess. Always ask interactively with the `AskUserQuestion` tool (multiple-choice questions the owner can answer in the dialog), never as a plain list of questions in your reply. When the work is done, ask whether the owner still has questions for you.
- One session per card. Ask before completing or starting a sprint.
- Follow the [release checklist](docs/release-checklist.md). Release tags are annotated with `git tag -m`.

## UI rules

- Read the matching page on the mockup canvas before writing UI (claude-artifacts artifact `fd190e34-35f0-43df-8c06-37e7cd8c9815`, files `project/<Page>.dc.html`; navigation is a top bar with a slim rail, and a bottom bar on phones). If you cannot read it, ask the owner. Match layout, copy and keycaps; solid buttons use `UKbd variant="onPrimary"`.
- Any Markdown input (descriptions, comments) uses the WYSIWYG `CardDescriptionEditor`, never a plain textarea.
- The card timeline shows comments and activity newest first, with the comment box on top. Preserve the `#` reference and `:` emoji pickers when editing Markdown.
- Icons are Tabler (`i-tabler-*`), never `i-lucide-*`. Check the name in `node_modules/@iconify-json/tabler/icons.json`.

## E2E rules

Every e2e page comes from `openPage()` in `test/helpers/page.ts` (waits for hydration and in-flight `/api` requests); lint forbids `createPage`/`waitForHydration` imports, `page.reload()` and `page.keyboard.type()` in specs. Use `reloadPage()`, `waitForIdle()` (no request in flight and the last response rendered).

- Hand every user and project a spec creates to `registerCleanup()` (`test/e2e-cleanup.ts`), the email as soon as the user exists; for rows a whole file shares, call `deleteCreatedRows()` in `afterAll`. A run that leaves users or projects behind fails and names them.
- The e2e project delays every `/api` response by `E2E_API_DELAY` (default 300 ms). To hunt a flake, rerun the spec with `E2E_API_DELAY=800`. Fix flakes at the cause, never with retries or longer timeouts.
- Closing a Nuxt UI popover restores focus to its trigger asynchronously; wait for it to close before focusing something else.
- `locator.press()` does not wait for the element to be enabled (`click()` does). Wait with `expect.poll(() => el.isEnabled())` first.
- Resolve theme tokens at assertion time, not up front. `innerText` includes `sr-only` text. Elements with `transition` fade after a dark/light toggle, so poll contrast checks.
- A `useLazyFetch` under the backlog or board needs `server: false`, or SSR causes a hydration mismatch.
- Nuxt UI toasts duplicate text into a hidden aria-live region: match with `{ exact: true }` or a role-scoped locator.
- Mutation-test risky tests (wiring, absence checks, counts, polls, persistence) in a scratch copy, never in the working tree (the owner's dev server runs from it with HMR): copy `git ls-files`, `.env`, `.env.test`, symlink `node_modules`, run `node_modules/.bin/nuxt prepare`, then `node_modules/.bin/vitest`.
