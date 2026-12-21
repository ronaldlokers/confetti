# Release checklist

Work through this list before tagging a release. Most checks run in CI on every pull request, so a release mostly confirms that `main` is green and the documentation is current.

## Before tagging

- [ ] The latest `ci` run on `main` passed. It covers:
  - lint, typecheck and the unit tests (`checks`);
  - every browser test, including the V1 journey in `app/journey.e2e.spec.ts`, which registers, creates a project and a card, moves it through the backlog and the board, adds a task and checks the activity (`e2e`);
  - the production build (`build`);
  - a clean deployment: the image is built from the checkout and started with `compose.yaml` and `.env.example`, and must report healthy and serve the login page (`image`).
- [ ] [Known limitations](../README.md#known-limitations) in the README match what the release does not do yet.
- [ ] The [configuration table](../README.md#configuration) and `.env.example` cover every new variable; `test/readme.unit.spec.ts` checks the table against `compose.yaml`.
- [ ] Any change an operator must act on before upgrading (a migration that can fail, a renamed variable) is described under [Upgrade](../README.md#upgrade) or [Migrations](../README.md#migrations).

## Tagging

1. Create an annotated tag on the verified green `main` commit and push it. Substitute the release version throughout:

   ```sh
   git switch main && git pull --ff-only
   git tag -a v1.3.0 -m "Release v1.3.0"
   git push origin v1.3.0
   ```

2. The `release` workflow builds the image for amd64 and arm64, pushes it to `ghcr.io/ronaldlokers/confetti` as `1.3.0`, `1.3` and `latest`, and creates a GitHub release with generated notes.

## After tagging

- [ ] The `release` run passed and the GitHub release exists.
- [ ] A deployment with `CONFETTI_VERSION` set to the new version starts, reports healthy (`docker compose ps`) and shows the version in the user menu.
